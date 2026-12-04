import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog } from "./catalog.ts";
import type { RouterConfig } from "./config.ts";

/**
 * What the tool list says about this tool. It travels with the tool schema rather than with the
 * system prompt rules, and has to be accurate on its own: the router section is absent whenever
 * everything is already listed.
 */
export const TOOL_DESCRIPTION =
	"Search every installed skill, listed or not, by task, file type, language or part of a name; load returns the path to read.";

/** The single line the host prints for this tool in its tools section. */
export const TOOL_PROMPT_SNIPPET = "skill — search, list, or locate any installed skill, listed or not";

/**
 * Rules the host adds to its rules section for this tool, paid for on every turn of every session.
 *
 * Only the two the router section cannot carry: the section already spells out the search, list
 * and load calls, so repeating them here buys nothing, and when there is no section (everything
 * is listed) the host's own skill block already tells the model to read the matching file.
 */
export const TOOL_PROMPT_GUIDELINES = [
	"Search and load a skill before starting work it covers, rather than working from memory.",
	'Never guess a skill\'s contents from its name: use action "load", then read the returned file.',
];

/** The host's own block, and the `<name>` that opens each `<skill>` inside it. */
const SKILL_BLOCK = /<available_skills>([\s\S]*?)<\/available_skills>/;
const SKILL_NAME = /<skill>\s*<name>([^<]*)<\/name>/g;

/** Undo `formatSkillsForPrompt`'s escaping, in the reverse of the order it applies it. */
function unescapeXml(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

/**
 * The names of the skills the host put in its own prompt, read back out of the prompt text.
 *
 * `session_start` fires before the host hands over `systemPromptOptions`, so the banner has to
 * read the list from the prompt the host has already built. Only the `<name>` that directly
 * opens a `<skill>` counts: the host escapes descriptions, so nothing inside one can be
 * mistaken for a skill.
 */
export function parsePromptSkillNames(prompt: string): string[] {
	const block = SKILL_BLOCK.exec(prompt)?.[1];
	if (block === undefined) return [];
	const names: string[] = [];
	for (const match of block.matchAll(SKILL_NAME)) {
		const name = unescapeXml((match[1] ?? "").trim());
		if (name.length > 0) names.push(name);
	}
	return names;
}

/** A stand-in for a real skill: the split looks at names only, and the prompt carries nothing else. */
function promptSkill(name: string): Skill {
	return {
		name,
		description: "",
		filePath: "",
		baseDir: "",
		sourceInfo: { path: "", source: "prompt", scope: "user", origin: "top-level" },
		disableModelInvocation: false,
	};
}

/**
 * How the router would split the skills a prompt lists, or `undefined` when it lists none.
 *
 * Counts only, for the banner: the real catalog is built from the host's own list on the first
 * turn, and this must not become a second, drifting copy of the split rules.
 */
export function routingCountsFromPrompt(
	prompt: string,
	config: RouterConfig,
): { listed: number; hidden: number } | undefined {
	const names = parsePromptSkillNames(prompt);
	if (names.length === 0) return undefined;
	const catalog = buildCatalog(names.map(promptSkill), config);
	return { listed: catalog.listed.length, hidden: catalog.hidden.length };
}
