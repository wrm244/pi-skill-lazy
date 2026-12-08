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
	/** Prebuilt token/tag index for this skill set. */
	index?: SearchIndex;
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

/** First letters of the words in a name, so "tdd" reaches `test-driven-development`. */
function acronymOf(name: string): string {
	const cached = ACRONYM_CACHE.get(name);
	if (cached !== undefined) return cached;
	const words = name.split(/[^A-Za-z0-9]+/).filter((word) => word.length > 0);
	const acronym = words.length < 2 ? "" : words.map((word) => word[0]!.toLowerCase()).join("");
	rememberIn(ACRONYM_CACHE, name, acronym, NAME_CACHE_LIMIT);
	return acronym;
}

/**
 * Strip the endings that turn one word into another, so "interaction" meets "interact" and
 * "automation" meets "automate". Deliberately crude: it only has to help a match, and the
 * description weight is small enough that a wrong stemming costs almost nothing.
 */
function stem(word: string): string {
	if (word.length <= 4) return word;
	const cached = STEM_CACHE.get(word);
	if (cached !== undefined) return cached;
	let stemmed = word;
	for (const suffix of ["ations", "ation", "ition", "ions", "ion", "ings", "ing", "ers", "er", "ed", "es", "s"]) {
		if (word.length - suffix.length >= 3 && word.endsWith(suffix)) {
			stemmed = word.slice(0, -suffix.length);
			break;
		}
	}
	rememberIn(STEM_CACHE, word, stemmed, STEM_CACHE_LIMIT);
	return stemmed;
}

/**
 * The scorer asks the same questions about the same strings on every turn: the acronym of a name,
 * the stem of a word, the normalised form of a query. Remembering the answers is what makes the
 * per-token work a Map lookup instead of a regex.
 */
const NAME_CACHE_LIMIT = 2048;
const STEM_CACHE_LIMIT = 8192;
const ACRONYM_CACHE = new Map<string, string>();
const STEM_CACHE = new Map<string, string>();
const NORMALIZE_CACHE = new Map<string, string>();

function rememberIn(cache: Map<string, string>, key: string, value: string, limit: number): string {
	if (cache.size >= limit) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, value);
	return value;
}

/** Lowercase and drop everything that is not a letter or a digit, so "code review" meets "code-review". */
function normalize(text: string): string {
	const cached = NORMALIZE_CACHE.get(text);
	if (cached !== undefined) return cached;
	const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
	return rememberIn(NORMALIZE_CACHE, text, normalized, NAME_CACHE_LIMIT);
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
function skillKey(skill: Skill): string {
	return `${skill.filePath}::${skill.name}::${skill.description}`;
}

function buildSkillText(skill: Skill): SkillText {
	const nameTokens = tokenize(skill.name);
	const descriptionTokens = tokenize(skill.description);
	return {
		nameTokens,
		lowerName: skill.name.toLowerCase(),
		normalizedName: normalize(skill.name),
		lowerDescription: skill.description.toLowerCase(),
		normalizedDescription: normalize(skill.description),
		stemmedDescription: new Set(descriptionTokens.map(stem)),
		dfTokens: new Set([...nameTokens, ...descriptionTokens]),
	};
}

/** Identity cache: the catalog keeps its own skill objects, so a repeating turn hits this one. */
const textByIdentity = new WeakMap<Skill, SkillText>();

function rememberSkillText(skill: Skill, built: SkillText): SkillText {
	textByIdentity.set(skill, built);
	const key = skillKey(skill);
	if (textCache.size >= TEXT_CACHE_LIMIT) {
		const oldest = textCache.keys().next().value;
		if (oldest !== undefined) textCache.delete(oldest);
	}
	textCache.set(key, built);
	return built;
}

function skillText(skill: Skill): SkillText {
	const identity = textByIdentity.get(skill);
	if (identity !== undefined) return identity;
	const key = skillKey(skill);
	const cached = textCache.get(key);
	if (cached) {
		// The same content arrived as a new object: keep both handles on the built text.
		textByIdentity.set(skill, cached);
		return cached;
	}
	return rememberSkillText(skill, buildSkillText(skill));
}

/** Tag words repeat across skills ("bench", "perf"), so tokenising each one twice is waste. */
const TAG_TOKEN_CACHE_LIMIT = 4096;
const tagTokenCache = new Map<string, string[]>();

function tagTokensOf(tag: string): string[] {
	const cached = tagTokenCache.get(tag);
	if (cached) return cached;
	const tokens = tokenize(tag);
	if (tagTokenCache.size >= TAG_TOKEN_CACHE_LIMIT) {
		const oldest = tagTokenCache.keys().next().value;
		if (oldest !== undefined) tagTokenCache.delete(oldest);
	}
	tagTokenCache.set(tag, tokens);
	return tokens;
}

interface IndexEntry {
	skill: Skill;
	text: SkillText;
	acronym: string;
	tags: string[];
}

function addToIndex(index: Map<string, Skill[]>, tokens: Iterable<string>, skill: Skill): void {
	for (const token of tokens) {
		if (token.length === 0) continue;
		const bucket = index.get(token);
		if (bucket) bucket.push(skill);
		else index.set(token, [skill]);
	}
}

/** Already-lowercase ASCII needs no normalising: tokenise() only ever emits this shape. */
const PLAIN_TOKEN = /^[a-z0-9]+$/;

/** Whether any name word starts with the token, or the token starts with the word. */
function nameTokenTouches(nameTokens: string[], token: string): boolean {
	for (const nameToken of nameTokens) {
		if (nameToken.startsWith(token) || token.startsWith(nameToken)) return true;
	}
	return false;
}

/** A tag match without allocating a flattened token list for every skill scored. */
function matchesTag(tags: string[], token: string): boolean {
	for (const tag of tags) {
		for (const tagToken of tagTokensOf(tag)) {
			if (tagToken === token || tagToken.startsWith(token)) return true;
		}
	}
	return false;
}

function addPrefixes(into: Set<string>, token: string): void {
	const normalized = PLAIN_TOKEN.test(token) ? token : normalize(token);
	for (let length = 2; length <= Math.min(normalized.length, 4); length++) into.add(normalized.slice(0, length));
}

function prefixesOf(token: string): Set<string> {
	const prefixes = new Set<string>();
	addPrefixes(prefixes, token);
	return prefixes;
}

/**
 * A token/tag index for one skill set. The catalog owns it, so name, description and tag changes
 * invalidate it with the same `/skills reload` that clears the catalog and the tag cache.
 */
export class SearchIndex {
	private readonly entries = new Map<Skill, IndexEntry>();
	private readonly tokenIndex = new Map<string, Skill[]>();
	private readonly prefixIndex = new Map<string, Skill[]>();
	private readonly acronymIndex = new Map<string, Skill[]>();
	private readonly dfCache = new WeakMap<Skill[], Map<string, number>>();
	private readonly members: Set<Skill>;
	private readonly allowedCache = new WeakMap<Skill[], Set<Skill>>();
	private readonly allSkills: Skill[];
	private tagIndex: Map<string, Skill[]> | undefined;

	constructor(skills: Skill[]) {
		this.allSkills = skills;
		this.members = new Set(skills);
		const seen = new Set<string>();
		const prefixes = new Set<string>();
		for (const skill of skills) {
			const text = rememberSkillText(skill, buildSkillText(skill));
			const acronym = acronymOf(skill.name);
			this.entries.set(skill, { skill, text, acronym, tags: [] });
			seen.clear();
			for (const token of text.dfTokens) seen.add(token);
			for (const token of text.stemmedDescription) seen.add(token);
			addToIndex(this.tokenIndex, seen, skill);
			prefixes.clear();
			for (const token of seen) addPrefixes(prefixes, token);
			addToIndex(this.prefixIndex, prefixes, skill);
			if (acronym.length > 1) addToIndex(this.acronymIndex, [acronym], skill);
		}
	}

	/** Document frequencies for this exact skill set, reused across turns. */
	df(skills: Skill[]): Map<string, number> {
		const cached = this.dfCache.get(skills);
		if (cached) return cached;
		const df = new Map<string, number>();
		for (const skill of skills) {
			const entry = this.entries.get(skill);
			if (!entry) continue;
			for (const token of entry.text.dfTokens) df.set(token, (df.get(token) ?? 0) + 1);
		}
		this.dfCache.set(skills, df);
		return df;
	}

	/** Tags captured when the index was built; empty until a search asks for tags. */
	tagsOf(skill: Skill): string[] {
		return this.entries.get(skill)?.tags ?? [];
	}

	private ensureTags(tagsOf: (skill: Skill) => string[]): Map<string, Skill[]> {
		if (this.tagIndex) return this.tagIndex;
		const index = new Map<string, Skill[]>();
		let reads = 0;
		for (const entry of this.entries.values()) {
			// Every tag costs a file read, so a catalog past the scan guard tags only its head:
			// the same budget the unindexed path spends on its strongest candidates.
			if (reads >= MAX_TAG_SCAN) break;
			reads++;
			let tags: string[] = [];
			try {
				tags = tagsOf(entry.skill) ?? [];
			} catch {
				tags = [];
			}
			entry.tags = tags;
			const tokens = new Set<string>();
			for (const tag of tags) {
				for (const token of tagTokensOf(tag)) {
					tokens.add(token);
					for (const prefix of prefixesOf(token)) tokens.add(prefix);
				}
			}
			addToIndex(index, tokens, entry.skill);
		}
		this.tagIndex = index;
		return index;
	}

	/** Skills that can possibly match one query token, tag or acronym. */
	candidates(skills: Skill[], query: ExpandedQuery, tagsOf?: (skill: Skill) => string[]): Skill[] {
		if (skills.length === 0 || query.tokens.length === 0) return skills;
		let allowed = this.allowedCache.get(skills);
		if (!allowed) {
			allowed = skills === this.allSkills ? this.members : new Set(skills);
			this.allowedCache.set(skills, allowed);
		}
		const found = new Set<Skill>();
		// A bucket holding a big share of the catalog cannot narrow anything: every skill in it
		// comes back only to be scored at zero. The floor keeps small catalogs out of this, where
		// the whole scan is short anyway.
		const noisyBucket = Math.max(24, Math.floor(skills.length * 0.2));
		const collect = (bucket: Skill[] | undefined): void => {
			if (!bucket || bucket.length > noisyBucket) return;
			for (const skill of bucket) if (allowed.has(skill)) found.add(skill);
		};

		for (const token of query.tokens) {
			collect(this.tokenIndex.get(token));
			for (const prefix of prefixesOf(token)) collect(this.prefixIndex.get(prefix));
		}
		const normalizedQuery = normalize(query.text);
		if (normalizedQuery.length > 1) collect(this.acronymIndex.get(normalizedQuery));
		if (normalizedQuery.length >= 2) {
			collect(this.prefixIndex.get(normalizedQuery.slice(0, Math.min(normalizedQuery.length, 4))));
		}
		for (const phrase of query.phrases) {
			const normalized = normalize(phrase);
			if (normalized.length >= 2) {
				collect(this.prefixIndex.get(normalized.slice(0, Math.min(normalized.length, 4))));
			}
		}
		if (tagsOf) {
			const tagIndex = this.ensureTags(tagsOf);
			for (const token of query.tokens) {
				collect(tagIndex.get(token));
				for (const prefix of prefixesOf(token)) collect(tagIndex.get(prefix));
			}
		}
		return found.size === 0 ? skills : [...found];
	}
}

export function createSearchIndex(skills: Skill[]): SearchIndex {
	return new SearchIndex(skills);
}

/** Score one skill for one query. Exported so tests and callers can reason about a single row. */
export function scoreSkillDetail(
	skill: Skill,
	query: ExpandedQuery,
	idf: Map<string, number>,
	tags: string[] = [],
): SkillScore {
	const text = skillText(skill);
	const normalizedQuery = normalize(query.text);

	let total = 0;
	let raw = 0;
	let strong = false;
	for (const token of query.tokens) {
		const strength = query.literal.has(token) ? 1 : ALIAS_TOKEN_WEIGHT;
		const cjk = isSingleCjkChar(token);
		let weight = 0;
		if (text.nameTokens.includes(token)) weight = NAME_WEIGHT;
		else if (token.length >= MIN_PREFIX && nameTokenTouches(text.nameTokens, token)) {
			weight = NAME_TOKEN_PREFIX_WEIGHT;
		}
		if (token.length >= MIN_PREFIX && text.lowerName.startsWith(token)) weight = Math.max(weight, NAME_PREFIX_WEIGHT);
		if (weight === 0 && matchesTag(tags, token)) weight = TAG_WEIGHT;
		if (weight === 0 && text.stemmedDescription.has(stem(token))) weight = DESCRIPTION_WEIGHT;
		if (weight === 0 && text.lowerDescription.includes(token)) weight = DESCRIPTION_SUBSTRING_WEIGHT;
		if (weight === 0) continue;
		// A fragment of a word is luck unless it is long enough to be what the person meant: "auth"
		// inside "authentication" is a lead, "th" inside "authentication" is not.
		const realWord =
			weight > DESCRIPTION_SUBSTRING_WEIGHT ||
			(weight === DESCRIPTION_SUBSTRING_WEIGHT && token.length >= MIN_SUBSTRING_STRONG);
		if (realWord && !cjk) strong = true;
		const adjusted = cjk ? weight * CJK_CHAR_WEIGHT : weight;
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
	const index = opts.index;
	const df = index ? index.df(skills) : documentFrequencies(skills);
	const idf = new Map<string, number>();
	for (const token of expanded.tokens) idf.set(token, Math.log(1 + skills.length / Math.max(1, df.get(token) ?? 0)));

	const scored = (skill: Skill, tags: string[]): SearchHit & { raw: number } => {
		const detail = scoreSkillDetail(skill, expanded, idf, tags);
		return { skill, score: detail.strong ? detail.score : 0, raw: detail.strong ? detail.raw : 0 };
	};

	let candidates: Skill[];
	let tagsFor: (skill: Skill) => string[];
	if (index) {
		// The index knows which skills share a token, prefix, acronym or tag with the query. Scoring
		// those once is the same ranking as scoring the whole catalog twice.
		candidates = index.candidates(skills, expanded, opts.tagsOf ? tagsOf : undefined);
		tagsFor = opts.tagsOf ? (skill) => index.tagsOf(skill) : () => [];
	} else {
		// Without an index, score every skill from text first and spend file reads on the few that
		// could still matter. Past MAX_TAG_SCAN only the strongest candidates get tags read.
		const base = skills
			.map((skill) => scored(skill, []))
			.filter((hit) => hit.score > 0)
			.sort(compareHits);
		candidates = skills.length <= MAX_TAG_SCAN ? skills : base.slice(0, MAX_TAG_CANDIDATES).map((hit) => hit.skill);
		tagsFor = opts.tagsOf ? tagsOf : () => [];
	}

	const hits = candidates
		.map((skill) => scored(skill, tagsFor(skill)))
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