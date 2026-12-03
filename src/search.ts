import type { Skill } from "@earendil-works/pi-coding-agent";
import { expandQuery, type ExpandedQuery } from "./aliases.ts";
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
const TAG_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 1.5;
const DESCRIPTION_SUBSTRING_WEIGHT = 1;
const PHRASE_WEIGHT = 2;

function countOf(haystack: string[], token: string): number {
	let count = 0;
	for (const entry of haystack) if (entry === token) count++;
	return count;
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

/** Score one skill for one query. Exported so tests and callers can reason about a single row. */
export function scoreSkill(skill: Skill, query: ExpandedQuery, idf: Map<string, number>, tags: string[] = []): number {
	const nameTokens = tokenize(skill.name);
	const description = skill.description.toLowerCase();
	const descriptionTokens = tokenize(skill.description);
	const tagTokens = tags.flatMap((tag) => tokenize(tag));
	const lowerName = skill.name.toLowerCase();

	let total = 0;
	for (const token of query.tokens) {
		let weight = 0;
		if (nameTokens.includes(token)) weight = NAME_WEIGHT;
		if (lowerName.startsWith(token)) weight = Math.max(weight, NAME_PREFIX_WEIGHT);
		if (weight === 0 && tagTokens.some((tagToken) => tagToken === token || tagToken.startsWith(token))) weight = TAG_WEIGHT;
		if (weight === 0) {
			const tf = countOf(descriptionTokens, token);
			if (tf > 0) weight = DESCRIPTION_WEIGHT * (1 + Math.log(tf));
			else if (description.includes(token)) weight = DESCRIPTION_SUBSTRING_WEIGHT;
		}
		if (weight === 0) continue;
		total += weight * (idf.get(token) ?? 1);
	}

	for (const phrase of query.phrases) {
		if (lowerName.includes(phrase) || description.includes(phrase)) total += PHRASE_WEIGHT;
	}

	return total;
}

/** Number of skills whose name, description or tags contain each token. */
function documentFrequencies(skills: Skill[], tagsOf: (skill: Skill) => string[]): Map<string, number> {
	const df = new Map<string, number>();
	for (const skill of skills) {
		const tokens = new Set([
			...tokenize(skill.name),
			...tokenize(skill.description),
			...tagsOf(skill).flatMap((tag) => tokenize(tag)),
		]);
		for (const token of tokens) df.set(token, (df.get(token) ?? 0) + 1);
	}
	return df;
}

/**
 * Rank skills against a free-text query.
 *
 * Scoring is per token: name hits weigh most, then tags, then the description, each damped by
 * term frequency and multiplied by an inverse document frequency so words that appear in every
 * description stop deciding the order. Ties break on the skill name, which keeps the output
 * stable between runs. When nothing scores at all, names within an edit distance of 2 are
 * returned instead, so a typo still lands somewhere sensible.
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

	const expanded = expandQuery(trimmed, opts.aliases);
	if (expanded.tokens.length === 0) return [];

	const df = documentFrequencies(skills, tagsOf);
	const idf = new Map<string, number>();
	for (const token of expanded.tokens) idf.set(token, Math.log(1 + skills.length / Math.max(1, df.get(token) ?? 0)));

	let hits: SearchHit[] = skills
		.map((skill) => ({ skill, score: scoreSkill(skill, expanded, idf, tagsOf(skill)) }))
		.filter((hit) => hit.score > 0);

	if (hits.length === 0) {
		const needle = trimmed.toLowerCase();
		hits = skills
			.map((skill) => ({ skill, score: editDistance(needle, skill.name.toLowerCase()) }))
			.filter((hit) => hit.score <= 2)
			.sort((a, b) => a.score - b.score || a.skill.name.localeCompare(b.skill.name))
			.map((hit) => ({ skill: hit.skill, score: 0 }));
		return hits.slice(0, opts.max);
	}

	return hits
		.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
		.slice(0, opts.max);
}

function expand(query: string, aliases: Record<string, string[]>) {
	// Kept local to avoid a cycle: aliases imports the tokenizer, search imports both.
	return expandQueryRef(query, aliases);
}

// Assigned below so the module graph stays acyclic at type level.
import { expandQuery as expandQueryRef } from "./aliases.ts";
