import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog, type Catalog } from "./catalog.ts";
import { renderSkillSection, SECTION_NAME } from "./section.ts";
import type { RouterState } from "./state.ts";

/**
 * Whether two skill lists hold the same skills in the same order. The host rebuilds its list
 * each turn, and a description can change on disk, so the text is compared too: an edited
 * `SKILL.md` should not keep answering searches with its old description. `baseDir` and
 * `disableModelInvocation` are compared as well, because they decide which side of the split a
 * skill lands on.
 */
function sameSkills(left: Skill[], right: Skill[] | undefined): boolean {
	if (right === undefined) return false;
	if (left === right) return true;
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index++) {
		const a = left[index];
		const b = right[index];
		if (a === b) continue;
		if (
			!a ||
			!b ||
			a.name !== b.name ||
			a.description !== b.description ||
			a.filePath !== b.filePath ||
			a.baseDir !== b.baseDir ||
			a.disableModelInvocation !== b.disableModelInvocation
		) {
			return false;
		}
	}
	return true;
}

/** The parts of the host's prompt options this plugin reads and rewrites. */
export interface PromptOptions {
	skills?: Skill[];
	sections?: Record<string, string>;
	/** Tools the host selected for this turn; the `skill` tool has to be among them. */
	selectedTools?: string[];
}

/** Name of the tool that reaches the hidden skills. */
const TOOL_NAME = "skill";

/**
 * Make sure the model can actually call the tool the prompt tells it to use. `pi --tools read`
 * replaces the whole selection, and the skill tool would otherwise never be declared.
 *
 * `hiddenTools` is deliberately left alone: the host rebuilds that list from its own declarations
 * after this handler returns, so anything written here is thrown away.
 */
function ensureTool(options: PromptOptions): void {
	const selected = options.selectedTools;
	if (selected === undefined || selected.includes(TOOL_NAME)) return;
	selected.push(TOOL_NAME);
}

/**
 * Replace the prompt's skill list with the always-listed ones and describe the rest.
 *
 * Mutates `options` in place, which is how `before_agent_start` hands changes back. Returns
 * `undefined` when routing is switched off or when the `skill` tool is not active, so callers
 * can tell "routed" from "no-op". Calling it twice with the same options is safe: the second
 * call reuses the catalog and writes the same values.
 */
export function applyRouting(state: RouterState, options: PromptOptions, toolActive = true): Catalog | undefined {
	const incoming = options.skills ?? [];
	// The host hands over a fresh array every turn, and it may hand back the filtered array we
	// wrote last turn (that is what `/skills reload` leaves behind). Telling those apart is the
	// whole point: the filtered list must never replace the pristine one.
	// whole point: the filtered list must never replace the pristine one. Identity cannot tell them
	// apart, because the host copies its arrays; content can.
	const ours = sameSkills(incoming, state.listedOut);
	const previous = state.catalog;
	const catalog =
		previous !== undefined && !ours && sameSkills(incoming, state.skills)
			? previous
			: buildCatalog(ours ? state.skills : incoming, state.config);
	if (!ours) state.skills = incoming;
	state.catalog = catalog;

	if (!state.config.enabled) return undefined;
	// Without the tool nothing can reach a hidden skill, so hiding them would only lose them: leave
	// the host's own list in the prompt and say nothing about a tool that is not there.
	if (!toolActive) return undefined;

	// `alwaysHide` must win even when nothing is left to hide behind the tool, so the listed
	// set is assigned unconditionally here.
	options.skills = catalog.listed;
	state.listedOut = catalog.listed;
	const sections = { ...(options.sections ?? {}) };
	if (catalog.hidden.length > 0) sections[SECTION_NAME] = renderSkillSection(catalog.hidden);
	else delete sections[SECTION_NAME];
	options.sections = sections;
	ensureTool(options);
	return catalog;
}
