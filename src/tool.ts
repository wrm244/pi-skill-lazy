import type { Skill } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { effectiveAliases } from "./aliases.ts";
import { buildCatalog, type Catalog } from "./catalog.ts";
import { searchSkills, type SearchHit } from "./search.ts";
import type { RouterState } from "./state.ts";
import { truncate } from "./text.ts";

/** Description length kept per search hit, so ten hits stay cheap. */
const MAX_DESCRIPTION = 120;

/** Hard ceiling on `search` hits, whatever the caller or the config asks for. */
const MAX_HITS = 20;

/**
 * `list` is a fallback for "I do not know what to search for", not a dump of the whole disk.
 * Past this many names the model gets the first hundred group by group and is told to search.
 */
const MAX_LISTED_NAMES = 100;

/** Arguments of one `skill` tool call. */
export interface SkillToolParams {
	action: "search" | "list" | "load";
	query?: string;
	name?: string;
	limit?: number;
}

/** What the tool hands back: the text for the model, and whether the call itself failed. */
export interface SkillToolResult {
	text: string;
	isError?: boolean;
}

/** Tool schema for the `skill` tool. */
export const skillToolParameters = Type.Object({
	action: StringEnum(["search", "list", "load"] as const),
	query: Type.Optional(Type.String({ description: "What the skill should do, e.g. \"spreadsheet formulas\" or \"单元测试\"." })),
	name: Type.Optional(Type.String({ description: "Exact skill name, for action \"load\"." })),
	limit: Type.Optional(
		Type.Integer({ minimum: 1, maximum: MAX_HITS, description: `How many hits to return, 1-${MAX_HITS}.` }),
	),
});


/** Escape a value for use inside a double-quoted attribute of the pointer element. */
function escapeAttr(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const MISS =
	"No skill matched. Search a shorter, more generic word, or use action \"list\" to see every skill name.";

/** One ranked hit per line: name, path, short description. */
export function formatSearchHits(hits: SearchHit[]): string {
	if (hits.length === 0) return MISS;
	const rows = hits.map(
		(hit) => `- ${hit.skill.name} — ${hit.skill.filePath} — ${truncate(hit.skill.description, MAX_DESCRIPTION)}`,
	);
	// A near spelling is a guess, and the model should hear that before it reads a file nobody
	// asked for: "png" and "pdf" are one edit apart and nothing else about them agrees.
	const note = hits.every((hit) => hit.fuzzy === true)
		? "\nNothing matched those words; these names have a similar spelling, not an exact match."
		: "";
	if (rows.length === 1) return `${rows[0]}\nRead that file with the read tool before following it.${note}`;
	return `${rows.join("\n")}\nRead the one that fits with the read tool; use action "load" for an exact name.${note}`;
}

/**
 * Every skill name, grouped by where it came from.
 *
 * Capped at `MAX_LISTED_NAMES` in total, because a thousand names in one result is a wall the
 * model stops reading; the tail is reported as a count with a pointer back to `search`.
 */
export function formatList(catalog: Catalog): string {
	if (catalog.all.length === 0) return "No skills are installed.";
	const lines: string[] = [];
	let shown = 0;
	for (const group of catalog.groups) {
		const names: string[] = [];
		for (const skill of group.skills) {
			if (shown >= MAX_LISTED_NAMES) break;
			names.push(`- ${skill.name}`);
			shown++;
		}
		if (names.length === 0) continue;
		const rest = group.skills.length - names.length;
		const header = rest > 0 ? `${group.source} (${group.skills.length}, showing ${names.length})` : `${group.source} (${group.skills.length})`;
		lines.push([header, ...names].join("\n"));
	}
	const hidden = catalog.all.length - shown;
	if (hidden > 0) {
		lines.push(`(+${hidden} more skills not listed here. Use action "search" with a word or two to find one.)`);
	}
	return lines.join("\n\n");
}

/** A pointer to the skill file, or the closest names when the lookup misses. */
export function formatLoadResult(skill: Skill | undefined, suggestions: SearchHit[]): string {
	if (skill) {
		return `<skill name="${escapeAttr(skill.name)}" location="${escapeAttr(skill.filePath)}" baseDir="${escapeAttr(skill.baseDir)}" />\nRead that file with the read tool before following it.`;
	}
	const closest = suggestions.map((hit) => hit.skill.name);
	const tail = closest.length > 0 ? ` Closest: ${closest.join(", ")}.` : "";
	return `No skill named that.${tail} Use action "list" to see every skill name.`;
}

function catalogOf(state: RouterState): Catalog {
	return state.catalog ?? buildCatalog(state.skills, state.config);
}

/** Exact name first, then a case-insensitive pass so `XLSX` still finds `xlsx`. */
function findByName(catalog: Catalog, name: string): Skill | undefined {
	const exact = catalog.byName.get(name);
	if (exact) return exact;
	const lowered = name.toLowerCase();
	return catalog.all.find((skill) => skill.name.toLowerCase() === lowered);
}

/**
 * Run one `skill` tool call.
 *
 * `search` is the only action that may read a file, and only for frontmatter tags; `list` and
 * `load` work purely from the catalog the prompt already built. `isError` is set only when the
 * call itself is malformed, never when it simply found nothing.
 */
export function executeSkillTool(state: RouterState, params: SkillToolParams): SkillToolResult {
	const catalog = catalogOf(state);

	if (params.action === "search") {
		const query = (params.query ?? "").trim() || (params.name ?? "").trim();
		if (query.length === 0) {
			return { text: 'Missing query. Call skill with action "search" and a query.', isError: true };
		}
		const requested = params.limit ?? state.config.maxSearchResults;
		const max = Math.min(MAX_HITS, Math.max(1, Math.trunc(requested)));
		const hits = searchSkills(catalog.all, query, {
			max,
			aliases: effectiveAliases(state.config.aliases),
			index: state.searchIndex,
			tagsOf: (skill) => state.tags.get(skill),
		});
		if (hits.length === 0) {
			return { text: `${MISS} (${catalog.all.length} skills are installed.)` };
		}
		return { text: formatSearchHits(hits) };
	}

	if (params.action === "list") return { text: formatList(catalog) };

	if (params.action === "load") {
		const name = (params.name ?? "").trim();
		if (name.length === 0) {
			return { text: 'Missing name. Call skill with action "load" and an exact skill name.', isError: true };
		}
		const skill = findByName(catalog, name);
		if (skill) {
			state.loaded.set(skill.name, (state.loaded.get(skill.name) ?? 0) + 1);
			return { text: formatLoadResult(skill, []) };
		}
		const suggestions = searchSkills(catalog.all, name, {
			max: 3,
			aliases: effectiveAliases(state.config.aliases),
			index: state.searchIndex,
			tagsOf: (skill) => state.tags.get(skill),
		});
		// A fragment of a long name is enough: "code review" should reach requesting-code-review
		// in one call instead of costing the model a second round trip through search.
		const needle = name.toLowerCase();
		const near =
			needle.length >= 3
				? suggestions.find((hit) => {
						const candidate = hit.skill.name.toLowerCase();
						return candidate.includes(needle) || needle.includes(candidate);
					})
				: undefined;
		if (near) {
			// It is a load: the model is about to read this file, so `/skills stats` should count it.
			state.loaded.set(near.skill.name, (state.loaded.get(near.skill.name) ?? 0) + 1);
			const others = suggestions.filter((hit) => hit !== near).map((hit) => hit.skill.name);
			const tail =
				others.length > 0
					? `\n(Matched by part of the name; if that is the wrong one, also close: ${others.join(", ")}.)`
					: `\n(Matched by part of the name, not exactly.)`;
			return { text: `${formatLoadResult(near.skill, [])}${tail}` };
		}
		return { text: formatLoadResult(undefined, suggestions) };
	}

	return { text: 'Unknown action. Use "search", "list" or "load".', isError: true };
}