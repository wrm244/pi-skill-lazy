import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog, type Catalog } from "./catalog.ts";
import { renderSkillSection, SECTION_NAME } from "./section.ts";
import type { RouterState } from "./state.ts";

/**
 * Whether two skill lists hold the same skills in the same order. The host rebuilds its list
 * each turn, so this lets the partition survive without re-sorting every prompt.
 */
function sameSkillNames(left: Skill[], right: Skill[]): boolean {
	if (left === right) return true;
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index++) {
		if (left[index] !== right[index] && left[index]?.name !== right[index]?.name) return false;
	}
	return true;
}

/** The parts of the host's prompt options this plugin reads and rewrites. */
export interface PromptOptions {
	skills?: Skill[];
	sections?: Record<string, string>;
}

/**
 * Replace the prompt's skill list with the always-listed ones and describe the rest.
 *
 * Mutates `options` in place, which is how `before_agent_start` hands changes back. Returns
 * `undefined` only when routing is switched off, so callers can tell "routed" from "no-op".
 * Calling it twice with the same options is safe: the second call reuses the catalog and
 * writes the same values.
 */
export function applyRouting(state: RouterState, options: PromptOptions): Catalog | undefined {
	if (!state.config.enabled) {
		state.skills = options.skills ?? [];
		state.catalog = buildCatalog(state.skills, state.config);
		return undefined;
	}

	const incoming = options.skills ?? [];
	const previous = state.catalog;
	// The host hands over a fresh array every turn, so this only hits when the caller already
	// passed us our own output — then the partition is still valid and recomputing it would
	// wrongly report "nothing hidden" for an already filtered list.
	const reused =
		previous !== undefined && (incoming === previous.listed || sameSkillNames(incoming, state.skills));
	const catalog = reused ? previous : buildCatalog(incoming, state.config);
	if (!reused) {
		state.skills = incoming;
		state.catalog = catalog;
	}

	// `alwaysHide` must win even when nothing is left to hide behind the tool, so the listed
	// set is assigned unconditionally here.
	options.skills = catalog.listed;
	const sections = { ...(options.sections ?? {}) };
	if (catalog.hidden.length > 0) sections[SECTION_NAME] = renderSkillSection(catalog.hidden);
	else delete sections[SECTION_NAME];
	options.sections = sections;
	return catalog;
}