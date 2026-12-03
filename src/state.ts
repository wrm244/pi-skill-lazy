import type { Skill } from "@earendil-works/pi-coding-agent";
import type { Catalog } from "./catalog.ts";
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
	/** When a skill was last loaded, as epoch milliseconds. */
	loaded: Map<string, number>;
}

/** Build the initial state for one session. */
export function createState(config: RouterConfig, configPath: string): RouterState {
	return { config, configPath, skills: [], catalog: undefined, tags: new TagCache(), loaded: new Map() };
}

/** The catalog for the current skills, rebuilt only when the prompt has not done it yet. */
export function currentCatalog(state: RouterState): Catalog | undefined {
	return state.catalog;
}