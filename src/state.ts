import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog, type Catalog } from "./catalog.ts";
import type { RouterConfig } from "./config.ts";
import { TagCache } from "./tags.ts";

/**
 * Everything the extension keeps between turns.
 *
 * Shared by the event wiring, the `skill` tool and the commands, which is why it lives in
 * its own module instead of inside the extension entry point.
 */
export interface RouterState {
	config: RouterConfig;
	/** Where the config was read from, for `/skills` and `/skills init`. */
	configPath: string;
	/** Last full skill list the host handed us, kept so the tool works before a run starts. */
	skills: Skill[];
	/** Catalog from the most recent prompt composition. */
	catalog?: Catalog;
	/** Lazily read frontmatter tags, cleared on `/skills reload`. */
	tags: TagCache;
	/** How often each skill was loaded through the `skill` tool. */
	loaded: Map<string, number>;
	/** Why the config file was rejected, so `/skills stats` can show it instead of hiding it. */
	configError?: string;
}

/** Build the initial state for one session. */
export function createState(config: RouterConfig, configPath: string): RouterState {
	return { config, configPath, skills: [], catalog: undefined, tags: new TagCache(), loaded: new Map() };
}

/**
 * Take the host's skill list when a command runs before the first prompt of a session,
 * so `/skills` and `/skills doctor` report real numbers instead of zeros.
 */
export function seedSkills(state: RouterState, skills: Skill[]): void {
	if (state.catalog === undefined && state.skills.length === 0) state.skills = skills;
}

/** The catalog for the current skills; built on demand before the first prompt runs. */
export function currentCatalog(state: RouterState): Catalog | undefined {
	if (state.catalog) return state.catalog;
	if (state.skills.length === 0) return undefined;
	return buildCatalog(state.skills, state.config);
}