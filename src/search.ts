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
 * Below this a hit is a coincidence of shared words rather than a lead, and an answer the
 * model believes is worse than an honest "nothing matched".
 */
const MIN_HIT_SCORE = 4;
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
	 * True when a query word matched the name, a tag or a description word, or the whole query
	 * matched a name. A score built only from substring luck or a repeated phrase is not a lead,
	 * and the caller drops it.
	 */
	strong: boolean;
}

/** Score one skill for one query. Exported so tests and callers can reason about a single row. */
export function scoreSkillDetail(
	skill: Skill,
	query: ExpandedQuery,
	idf: Map<string, number>,
	tags: string[] = [],
): SkillScore {
	const nameTokens = tokenize(skill.name);
	const lowerName = skill.name.toLowerCase();
	const normalizedName = normalize(skill.name);
	const description = skill.description.toLowerCase();
	const descriptionTokens = tokenize(skill.description);
	const tagTokens = tags.flatMap((tag) => tokenize(tag));
	const normalizedQuery = normalize(query.text);

	let total = 0;
	let strong = false;
	const stemmedDescription = new Set(descriptionTokens.map(stem));
	for (const token of query.tokens) {
		const strength = query.literal.has(token) ? 1 : ALIAS_TOKEN_WEIGHT;
		let weight = 0;
		if (nameTokens.includes(token)) weight = NAME_WEIGHT;
		else if (
			token.length >= MIN_PREFIX &&
			nameTokens.some((nameToken) => nameToken.startsWith(token) || token.startsWith(nameToken))
		) {
			weight = NAME_TOKEN_PREFIX_WEIGHT;
		}
		if (token.length >= MIN_PREFIX && lowerName.startsWith(token)) weight = Math.max(weight, NAME_PREFIX_WEIGHT);
		if (weight === 0 && tagTokens.some((tagToken) => tagToken === token || tagToken.startsWith(token))) {
			weight = TAG_WEIGHT;
		}
		if (weight === 0 && stemmedDescription.has(stem(token))) weight = DESCRIPTION_WEIGHT;
		if (weight === 0 && description.includes(token)) weight = DESCRIPTION_SUBSTRING_WEIGHT;
		if (weight === 0) continue;
		if (weight > DESCRIPTION_SUBSTRING_WEIGHT && !isSingleCjkChar(token)) strong = true;
		const adjusted = isSingleCjkChar(token) ? weight * CJK_CHAR_WEIGHT : weight;
		total += adjusted * (idf.get(token) ?? 1) * strength;
	}

	// A query that is most of a skill's name ("code review" for requesting-code-review) is a
	// strong signal, and one that token matching alone misses because the separators differ.
	if (normalizedQuery.length >= MIN_CONTAINMENT && normalizedName.includes(normalizedQuery)) {
		total += NAME_CONTAINMENT_WEIGHT;
		strong = true;
	} else if (normalizedQuery.length >= 4 && normalize(description).includes(normalizedQuery)) {
		total += DESCRIPTION_CONTAINMENT_WEIGHT;
	}

	// An acronym is how people name a skill in a hurry: "tdd" is test-driven-development.
	const acronym = acronymOf(skill.name);
	if (acronym.length > 1 && acronym === normalizedQuery) {
		total += NAME_ACRONYM_WEIGHT;
		strong = true;
	}

	for (const phrase of query.phrases) {
		if (lowerName.includes(phrase) || description.includes(phrase)) total += PHRASE_WEIGHT;
	}

	return { score: total, strong };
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
		byText(left.skill.name, right.skill.name)
	);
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
		const tokens = new Set([...tokenize(skill.name), ...tokenize(skill.description)]);
		for (const token of tokens) df.set(token, (df.get(token) ?? 0) + 1);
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
 * When nothing scores at all, the ranking degrades twice before giving up: names that contain a
 * query word, then names within an edit distance of 2. A typo or a one-word query still lands
 * somewhere sensible instead of returning nothing.
 */
export function searchSkills(skills: Skill[], query: string, opts: SearchOptions): SearchHit[] {
	const trimmed = query.trim();
	if (trimmed.length === 0) return [];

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

	const scored = (skill: Skill, tags: string[]): SearchHit => {
		const detail = scoreSkillDetail(skill, expanded, idf, tags);
		return { skill, score: detail.strong ? detail.score : 0 };
	};

	// Score everything from the text in memory first, then spend the file reads on the few that
	// could still matter: a tag should reorder the top of the list, not re-read the whole disk.
	const base = skills
		.map((skill) => scored(skill, []))
		.filter((hit) => hit.score > 0)
		.sort(compareHits);
	const rescored = skills.length <= MAX_TAG_SCAN ? skills : base.slice(0, MAX_TAG_CANDIDATES).map((hit) => hit.skill);

	let hits: SearchHit[] = rescored
		.map((skill) => scored(skill, opts.tagsOf ? tagsOf(skill) : []))
		.filter((hit) => hit.score >= MIN_HIT_SCORE);

	if (hits.length === 0) {
		// Nothing scored, which includes queries the tokenizer threw away entirely, such as a
		// single Han character or pure punctuation. Fall back to names near the raw query, so a
		// typo still lands somewhere sensible.
		const needle = normalize(trimmed);
		hits = skills
			.map((skill) => ({ skill, score: editDistance(needle, normalize(skill.name)) }))
			.filter((hit) => hit.score <= 2)
			.sort((a, b) => a.score - b.score || byText(a.skill.name, b.skill.name));
		return hits.slice(0, opts.max).map((hit) => ({ skill: hit.skill, score: 0 }));
	}

	return hits.sort(compareHits).slice(0, opts.max);
}