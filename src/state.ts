import type { Skill } from "@earendil-works/pi-coding-agent";
import { buildCatalog, type Catalog } from "./catalog.ts";
import { createSearchIndex, type SearchIndex } from "./search.ts";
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
	/**
	 * The pristine list the host handed us. Never overwritten with the filtered list this
	 * plugin writes back, or `/skills reload` would rebuild the catalog from its own output.
	 */
	skills: Skill[];
	/** The exact array last assigned to `options.skills`, so a filtered list can be recognised. */
	listedOut?: Skill[];
	/** Catalog from the most recent prompt composition. */
	catalog?: Catalog;
	/** Token/tag index for the catalog's skills, invalidated with the catalog. */
	searchIndex?: SearchIndex;
	/** Lazily read frontmatter tags, cleared on `/skills reload`. */
	tags: TagCache;
	/** How often each skill was loaded through the `skill` tool. */
	loaded: Map<string, number>;
	/** Why the config file was rejected, so `/skills stats` can show it instead of hiding it. */
	configError?: string;
	/**
	 * Whether the host actually exposes the `skill` tool this session. `undefined` means it was
	 * never checked; `false` means routing is a no-op because nothing can reach a hidden skill.
	 */
	toolActive?: boolean;
}

/** Build the initial state for one session. */
export function createState(config: RouterConfig, configPath: string): RouterState {
	return {
		config,
		configPath,
		skills: [],
		catalog: undefined,
		tags: new TagCache(),
		loaded: new Map(),
	};
}

/**
 * Take the host's skill list when a command runs before the first prompt of a session,
 * so `/skills` and `/skills doctor` report real numbers instead of zeros.
 */
export function seedSkills(state: RouterState, skills: Skill[]): void {
	if (state.catalog === undefined && state.skills.length === 0) state.skills = skills;
}

/** Forget everything derived from the config, so the next prompt rebuilds it. */
export function invalidateCatalog(state: RouterState): void {
	state.catalog = undefined;
	state.searchIndex = undefined;
	state.tags.clear();
}

/** The catalog for the current skills; built on demand before the first prompt runs. */
export function currentCatalog(state: RouterState): Catalog | undefined {
	if (state.catalog) {
		if (!state.searchIndex && state.skills.length > 0) state.searchIndex = createSearchIndex(state.skills);
		return state.catalog;
	}
	if (state.skills.length === 0) return undefined;
	// Keep what was built: the tool, the commands and the hint all ask for the catalog, and
	// rebuilding it per caller is the same work three times over.
	state.catalog = buildCatalog(state.skills, state.config);
	state.searchIndex = createSearchIndex(state.skills);
	return state.catalog;
}