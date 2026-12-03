import type { Skill } from "@earendil-works/pi-coding-agent";
import { effectiveAliases } from "./aliases.ts";
import { searchSkills } from "./search.ts";
import { currentCatalog, type RouterState } from "./state.ts";

/**
 * A hint is an interruption, so it only appears when the request is a clear match. One word in
 * common with a description is noise; a query word in the skill's own name, tags or description
 * is a lead.
 */
const HINT_MIN_SCORE = 8;

/** One skill named in a hint, plus the message that carries it. */
export interface PromptHint {
	skillName: string;
	text: string;
}

/**
 * The message prepended to a turn when the user's words clearly match a hidden skill.
 *
 * The system prompt only asks the model to search, which works when it chooses to. This names
 * the skill and the file to read in the turn itself, where the work starts, and asks for one
 * `read` rather than a tool call the model has to decide to make first.
 */
export function buildPromptHint(state: RouterState, text: string): PromptHint | undefined {
	if (!state.config.enabled || !state.config.annotatePrompt) return undefined;
	const prompt = text.trim();
	if (prompt.length === 0 || prompt.startsWith("/")) return undefined;

	const catalog = currentCatalog(state);
	if (!catalog || catalog.hidden.length === 0) return undefined;

	const aliases = effectiveAliases(state.config.aliases);
	const [best] = searchSkills(catalog.hidden, prompt, { max: 1, aliases });
	if (!best || best.score < HINT_MIN_SCORE) return undefined;
	return { skillName: best.skill.name, text: renderHint(best.skill) };
}

/** Render the hint: what the skill is for and the exact file to read, nothing to look up. */
export function renderHint(skill: Skill): string {
	const description = skill.description.replace(/\s+/g, " ").trim().slice(0, 200);
	return (
		`skill-lazy: the installed skill "${skill.name}" looks relevant to this request (${description}). ` +
		`Read ${skill.filePath} with the read tool before starting, and follow it; ` +
		`if it turns out not to fit, call skill({action:"search", query:"<the user's words>"}) instead.`
	);
}
