import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog, type Catalog } from "./catalog.ts";
import { renderSkillSection, SECTION_NAME } from "./section.ts";
import type { RouterState } from "./state.ts";

/** The parts of the host's prompt options this plugin reads and rewrites. */
export interface PromptOptions {
	skills?: Skill[];
	sections?: Record<string, string>;
}

/**
 * Replace the prompt's skill list with the always-listed ones and describe the rest.
 *
 * Mutates `options` in place, which is how `before_agent_start` hands changes back. Returns
 * `undefined` when it stays out of the way (disabled, or nothing would be hidden), so callers
 * can tell "routed" from "no-op". Calling it twice with the same options is safe and changes
 * nothing the second time.
 */
export function applyRouting(state: RouterState, options: PromptOptions): Catalog | undefined {
	const skills = options.skills ?? [];
	if (state.catalog && skills === state.catalog.listed) return state.catalog;

	state.skills = skills;
	const catalog = buildCatalog(skills, state.config);
	state.catalog = catalog;

	if (!state.config.enabled || catalog.degenerate) return undefined;

	options.skills = catalog.listed;
	options.sections = { ...(options.sections ?? {}), [SECTION_NAME]: renderSkillSection(catalog.hidden) };
	return catalog;
}