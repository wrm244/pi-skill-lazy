import type { Skill } from "@earendil-works/pi-coding-agent";
import { expandQuery, type ExpandedQuery } from "./aliases.ts";
import { byText } from "./catalog.ts";
import { tokenize } from "./tokenize.ts";

/** Everything the ranker needs beyond the skills themselves. */
export interface SearchOptions {
	/** How many hits to return at most. */
	max: number;
	/** Query aliases (built-in table merged with the user's). */
	aliases: Record<string, string[]>;
	/** Optional tags per skill; a throwing lookup is treated as "no tags". */
	tagsOf?: (skill: Skill) => string[];
}

/** One ranked skill. */
export interface SearchHit {
	skill: Skill;
	score: number;
	/** Set when nothing matched and the name is only within a typo of the query. */
	fuzzy?: boolean;
}

/** Weights from the design: a name hit beats a tag hit beats a description hit. */
const NAME_WEIGHT = 6;
const NAME_PREFIX_WEIGHT = 8;
const NAME_TOKEN_PREFIX_WEIGHT = 4;
const NAME_CONTAINMENT_WEIGHT = 9;
const NAME_ACRONYM_WEIGHT = 9;
const TAG_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 1.5;
const DESCRIPTION_SUBSTRING_WEIGHT = 1;
const DESCRIPTION_CONTAINMENT_WEIGHT = 3;
const PHRASE_WEIGHT = 2;
/** An alias word is a guess at what the person meant, so it counts less than their own words. */
const ALIAS_TOKEN_WEIGHT = 0.5;
/** Shortest query worth matching against whole names, so noise like "ab" scores nothing. */
const MIN_CONTAINMENT = 3;
/**
 * A single CJK character is a weak signal: 个 and 的 appear in most Chinese descriptions, and a
 * character match alone must never outrank a whole word. It only nudges an otherwise close call.
 */
const CJK_CHAR_WEIGHT = 0.3;

/** Whether a token is one CJK character, which needs the reduced weight above. */
function isSingleCjkChar(token: string): boolean {
	return token.length === 1 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(token);
}

/** Shortest token worth a prefix bonus: "me" should not reach Mermaid, "merm" should. */
const MIN_PREFIX = 3;
/**
/**
 * The least evidence a hit needs before it is shown, measured on the undecayed score.
 *
 * The gate used to sit on the idf-damped score, which made it depend on the size of the install:
 * with a few dozen skills, one rare word in a description scored 1.5 × ln(1 + 36/3) = 3.72 and was
 * dropped as a coincidence, so "fix authentication" found nothing while "authentication" alone did.
 * One description word is 1.5, a four-character fragment of one is 1, and an alias-only guess is at
 * most half of either, so a single word the person actually typed is a lead and a single guessed one
 * is not.
 */
const MIN_HIT_SCORE = 1;

/** Shortest fragment of a description word that counts as a real match rather than luck. */
const MIN_SUBSTRING_STRONG = 4;

/** Nothing shorter than this is compared against whole names for a typo. */
const FUZZY_MIN_LENGTH = 4;
/** A word this short only forgives one edit, or "xlsx" would swallow every four-letter name. */
const FUZZY_SHORT_LENGTH = 4;
const FUZZY_SHORT_DISTANCE = 1;
const FUZZY_MAX_DISTANCE = 2;
/**
 * A typical install has a few dozen skills, so every one can have its tags read once per search
 * and cached. Only a much larger install gets the cheaper path, where tags are read for the
 * candidates that already scored.
 */
const MAX_TAG_SCAN = 300;
/** How many candidates get their frontmatter read for tags in the cheap path. */
const MAX_TAG_CANDIDATES = 200;

/**
 * Words that carry no meaning on their own. They are dropped from the query only: an alias
 * value is a deliberate guess and is kept whole.
 */
const STOPWORDS = new Set([
	"a", "about", "all", "an", "and", "any", "are", "as", "at", "be", "been", "but", "by", "can",
	"could", "did", "do", "does", "for", "from", "get", "give", "had", "has", "have", "help", "how",
	"i", "if", "in", "into", "is", "it", "its", "just", "let", "like", "make", "made", "may", "me",
	"might", "must", "my", "need", "no", "not", "of", "on", "one", "only", "or", "our", "out",
	"please", "read", "should", "show", "so", "some", "than", "that", "the", "their", "them", "then",
	"there", "these", "they", "this", "to", "up", "us", "use", "using", "want", "was", "we", "were",
	"what", "when", "where", "which", "who", "why", "will", "with", "would", "write", "you", "your",
]);

function countOf(haystack: string[], token: string): number {
	let count = 0;
	for (const entry of haystack) if (entry === token) count++;
	return count;
}

/** First letters of the words in a name, so "tdd" reaches `test-driven-development`. */
function acronymOf(name: string): string {
	const words = name.split(/[^A-Za-z0-9]+/).filter((word) => word.length > 0);
	return words.length < 2 ? "" : words.map((word) => word[0]!.toLowerCase()).join("");
}

/**
 * Strip the endings that turn one word into another, so "interaction" meets "interact" and
 * "automation" meets "automate". Deliberately crude: it only has to help a match, and the
 * description weight is small enough that a wrong stemming costs almost nothing.
 */
function stem(word: string): string {
	if (word.length <= 4) return word;
	for (const suffix of ["ations", "ation", "ition", "ions", "ion", "ings", "ing", "ers", "er", "ed", "es", "s"]) {
		if (word.length - suffix.length >= 3 && word.endsWith(suffix)) return word.slice(0, -suffix.length);
	}
	return word;
}

/** Lowercase and drop everything that is not a letter or a digit, so "code review" meets "code-review". */
function normalize(text: string): string {
	return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Levenshtein distance, used only for typo fallback. */
export function editDistance(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;
	let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
		}
		previous = current;
	}
	return previous[b.length]!;
}

/** The score for one skill, plus whether any query word matched something real. */
export interface SkillScore {
	score: number;
	/**
	 * The same evidence before the inverse document frequency damps it. The ranking uses `score`;
	 * the gate that decides whether a hit is shown at all uses `raw`, because idf depends on how
	 * many skills are installed and must not decide whether a word counts as a match.
	 */
	raw: number;
	/**
	 * True when a query word matched the name, a tag or a description word, or the whole query
	 * matched a name. A score built only from substring luck or a repeated phrase is not a lead,
	 * and the caller drops it.
	 */
	strong: boolean;
}

/** The tokenised form of one skill, which every search would otherwise rebuild from scratch. */
interface SkillText {
	nameTokens: string[];
	lowerName: string;
	normalizedName: string;
	lowerDescription: string;
	normalizedDescription: string;
	stemmedDescription: Set<string>;
	dfTokens: Set<string>;
}

const TEXT_CACHE_LIMIT = 512;
const textCache = new Map<string, SkillText>();

/**
 * Tokenise one skill, cached by path and text.
 *
 * A search tokenises every skill, and the prompt hint runs a search on every turn, so this work is
 * worth keeping. The key carries the text itself: a skill edited on disk gets a new key, and no
 * file has to be stat'ed to notice.
 */
function skillText(skill: Skill): SkillText {
	const key = `${skill.filePath}::${skill.name}::${skill.description}`;
	const cached = textCache.get(key);
	if (cached) return cached;
	const nameTokens = tokenize(skill.name);
	const descriptionTokens = tokenize(skill.description);
	const built: SkillText = {
		nameTokens,
		lowerName: skill.name.toLowerCase(),
		normalizedName: normalize(skill.name),
		lowerDescription: skill.description.toLowerCase(),
		normalizedDescription: normalize(skill.description),
		stemmedDescription: new Set(descriptionTokens.map(stem)),
		dfTokens: new Set([...nameTokens, ...descriptionTokens]),
	};
	if (textCache.size >= TEXT_CACHE_LIMIT) {
		const oldest = textCache.keys().next().value;
		if (oldest !== undefined) textCache.delete(oldest);
	}
	textCache.set(key, built);
	return built;
}

/** Score one skill for one query. Exported so tests and callers can reason about a single row. */
export function scoreSkillDetail(
	skill: Skill,
	query: ExpandedQuery,
	idf: Map<string, number>,
	tags: string[] = [],
): SkillScore {
	const text = skillText(skill);
	const tagTokens = tags.flatMap((tag) => tokenize(tag));
	const normalizedQuery = normalize(query.text);

	let total = 0;
	let raw = 0;
	let strong = false;
	for (const token of query.tokens) {
		const strength = query.literal.has(token) ? 1 : ALIAS_TOKEN_WEIGHT;
		let weight = 0;
		if (text.nameTokens.includes(token)) weight = NAME_WEIGHT;
		else if (
			token.length >= MIN_PREFIX &&
			text.nameTokens.some((nameToken) => nameToken.startsWith(token) || token.startsWith(nameToken))
		) {
			weight = NAME_TOKEN_PREFIX_WEIGHT;
		}
		if (token.length >= MIN_PREFIX && text.lowerName.startsWith(token)) weight = Math.max(weight, NAME_PREFIX_WEIGHT);
		if (weight === 0 && tagTokens.some((tagToken) => tagToken === token || tagToken.startsWith(token))) {
			weight = TAG_WEIGHT;
		}
		if (weight === 0 && text.stemmedDescription.has(stem(token))) weight = DESCRIPTION_WEIGHT;
		if (weight === 0 && text.lowerDescription.includes(token)) weight = DESCRIPTION_SUBSTRING_WEIGHT;
		if (weight === 0) continue;
		// A fragment of a word is luck unless it is long enough to be what the person meant: "auth"
		// inside "authentication" is a lead, "th" inside "authentication" is not.
		const realWord =
			weight > DESCRIPTION_SUBSTRING_WEIGHT ||
			(weight === DESCRIPTION_SUBSTRING_WEIGHT && token.length >= MIN_SUBSTRING_STRONG);
		if (realWord && !isSingleCjkChar(token)) strong = true;
		const adjusted = isSingleCjkChar(token) ? weight * CJK_CHAR_WEIGHT : weight;
		raw += adjusted * strength;
		total += adjusted * (idf.get(token) ?? 1) * strength;
	}

	// A query that is most of a skill's name ("code review" for requesting-code-review) is a
	// strong signal, and one that token matching alone misses because the separators differ.
	if (normalizedQuery.length >= MIN_CONTAINMENT && text.normalizedName.includes(normalizedQuery)) {
		total += NAME_CONTAINMENT_WEIGHT;
		raw += NAME_CONTAINMENT_WEIGHT;
		strong = true;
	} else if (normalizedQuery.length >= 4 && text.normalizedDescription.includes(normalizedQuery)) {
		total += DESCRIPTION_CONTAINMENT_WEIGHT;
		raw += DESCRIPTION_CONTAINMENT_WEIGHT;
	}

	// An acronym is how people name a skill in a hurry: "tdd" is test-driven-development.
	const acronym = acronymOf(skill.name);
	if (acronym.length > 1 && acronym === normalizedQuery) {
		total += NAME_ACRONYM_WEIGHT;
		raw += NAME_ACRONYM_WEIGHT;
		strong = true;
	}

	for (const phrase of query.phrases) {
		if (text.lowerName.includes(phrase) || text.lowerDescription.includes(phrase)) {
			total += PHRASE_WEIGHT;
			raw += PHRASE_WEIGHT;
		}
	}

	return { score: total, raw, strong };
}

/** Score one skill for one query, without the detail the ranking needs. */
export function scoreSkill(skill: Skill, query: ExpandedQuery, idf: Map<string, number>, tags: string[] = []): number {
	return scoreSkillDetail(skill, query, idf, tags).score;
}

/** Best score first; on a tie the shorter name wins, because it is the more specific skill. */
function compareHits(left: SearchHit, right: SearchHit): number {
	return (
		right.score - left.score ||
		left.skill.name.length - right.skill.name.length ||
		byText(left.skill.name, right.skill.name) ||
		// Two sources can install the same name; the path is what makes the order reproducible.
		byText(left.skill.filePath, right.skill.filePath)
	);
}

/**
 * Keep the best hit per skill name. Two sources can install the same name, and a result list that
 * shows `xlsx` twice spends a slot on a distinction the model cannot act on: `load` resolves it
 * the same way every time.
 */
function uniqueByName(hits: SearchHit[]): SearchHit[] {
	const seen = new Set<string>();
	return hits.filter((hit) => {
		if (seen.has(hit.skill.name)) return false;
		seen.add(hit.skill.name);
		return true;
	});
}

/** Drop filler words from the query, keeping the expanded alias words as they are. */
function withoutStopwords(query: ExpandedQuery): ExpandedQuery {
	const tokens = query.tokens.filter((token) => !STOPWORDS.has(token));
	if (tokens.length === query.tokens.length) return query;
	return { ...query, tokens, literal: new Set([...query.literal].filter((token) => !STOPWORDS.has(token))) };
}

/**
 * Number of skills whose name or description contain each token.
 *
 * Tags are left out on purpose: reading frontmatter is a file read per skill, and doing that for
 * a thousand skills inside one tool call is a stall the user feels. Tags are read later, and only
 * for the candidates that already scored.
 */
function documentFrequencies(skills: Skill[]): Map<string, number> {
	const df = new Map<string, number>();
	for (const skill of skills) {
		for (const token of skillText(skill).dfTokens) df.set(token, (df.get(token) ?? 0) + 1);
	}
	return df;
}

/**
 * Rank skills against a free-text query.
 *
 * Scoring is per token: name hits weigh most, then tags, then the description, each damped by
 * term frequency, multiplied by an inverse document frequency so words that appear in every
 * description stop deciding the order, and halved for words the query only reached through the
 * alias table. A query that covers most of a name scores on its own, which is how a partial name
 * such as "code review" still finds `requesting-code-review`, and an acronym such as "tdd" finds
 * `test-driven-development`. Ties go to the shorter name, then to the name itself, so the order is
 * stable between runs.
 *
 * The idf damping only decides the order; whether a hit is shown at all is decided on the undecayed
 * score, so a rare word keeps matching however many skills are installed.
 *
 * When nothing scores at all, a single word within a typo of a name is returned and flagged
 * `fuzzy`, so a misspelt name still lands somewhere instead of returning nothing. A sentence is
 * not a misspelt name, so anything with a space in it is left alone.
 */
export function searchSkills(skills: Skill[], query: string, opts: SearchOptions): SearchHit[] {
	const trimmed = query.trim();
	if (trimmed.length === 0) return [];
	// A caller that passes 0, a negative or NaN gets one hit rather than a silent empty list, which
	// reads as "nothing matches" and sends the model off to guess.
	const max = Number.isFinite(opts.max) ? Math.max(1, Math.trunc(opts.max)) : 1;

	const tagsOf = (skill: Skill): string[] => {
		if (!opts.tagsOf) return [];
		try {
			return opts.tagsOf(skill) ?? [];
		} catch {
			return [];
		}
	};

	const expanded = withoutStopwords(expandQuery(trimmed, opts.aliases));
	const df = documentFrequencies(skills);
	const idf = new Map<string, number>();
	for (const token of expanded.tokens) idf.set(token, Math.log(1 + skills.length / Math.max(1, df.get(token) ?? 0)));

	const scored = (skill: Skill, tags: string[]): SearchHit & { raw: number } => {
		const detail = scoreSkillDetail(skill, expanded, idf, tags);
		return { skill, score: detail.strong ? detail.score : 0, raw: detail.strong ? detail.raw : 0 };
	};

	// Score everything from the text in memory first, then spend the file reads on the few that
	// could still matter: a tag should reorder the top of the list, not re-read the whole disk.
	const base = skills
		.map((skill) => scored(skill, []))
		.filter((hit) => hit.score > 0)
		.sort(compareHits);
	// Past MAX_TAG_SCAN only the strongest candidates get their frontmatter read, so a skill that
	// matches nothing but a tag drops out of the results. That is the price of not reading a
	// thousand files per search.
	const rescored = skills.length <= MAX_TAG_SCAN ? skills : base.slice(0, MAX_TAG_CANDIDATES).map((hit) => hit.skill);

	const hits = rescored
		.map((skill) => scored(skill, opts.tagsOf ? tagsOf(skill) : []))
		.filter((hit) => hit.score > 0 && hit.raw >= MIN_HIT_SCORE);

	if (hits.length === 0) return fuzzyHits(skills, trimmed, max);

	return uniqueByName(hits.sort(compareHits))
		.slice(0, max)
		.map(({ skill, score }) => ({ skill, score }));
}

/**
 * Names within a typo of the query, for when nothing scored at all.
 *
 * Only a single word gets this: a sentence is not a misspelt name, and comparing one against every
 * name produced leads such as "png" for `pdf`. A short word gets a shorter leash for the same
 * reason. The hits are flagged `fuzzy`, because a near spelling is a guess, not a match.
 */
function fuzzyHits(skills: Skill[], query: string, max: number): SearchHit[] {
	if (/\s/.test(query)) return [];
	const needle = normalize(query);
	if (needle.length < FUZZY_MIN_LENGTH) return [];
	const allowed = needle.length <= FUZZY_SHORT_LENGTH ? FUZZY_SHORT_DISTANCE : FUZZY_MAX_DISTANCE;
	return uniqueByName(
		skills
			.map((skill) => ({ skill, distance: editDistance(needle, normalize(skill.name)) }))
			.filter((hit) => hit.distance <= allowed)
			.sort(
				(left, right) =>
					left.distance - right.distance ||
					byText(left.skill.name, right.skill.name) ||
					byText(left.skill.filePath, right.skill.filePath),
			)
			.map((hit) => ({ skill: hit.skill, score: 0, fuzzy: true })),
	).slice(0, max);
}