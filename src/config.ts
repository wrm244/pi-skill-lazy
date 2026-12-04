import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Routing policy for the plugin. Everything here can be set by the user in `skill-lazy.json`. */
export interface RouterConfig {
	/** Master switch. `false` makes the extension a no-op. */
	enabled: boolean;
	/** Skill names that always stay in the system prompt. Missing names are ignored. */
	alwaysList: string[];
	/** Glob patterns (`*` only) matched against skill names, kept in the system prompt. */
	alwaysListPatterns: string[];
	/** Skill names or glob patterns removed from the prompt and from the `skill` tool. */
	alwaysHide: string[];
	/** When there are this many skills or fewer in total, list everything and do nothing. */
	listAllBelow: number;
	/** How many hits the `skill` tool and `/skills search` return. */
	maxSearchResults: number;
	/** Extra query aliases merged on top of the built-in table (user keys win). */
	aliases: Record<string, string[]>;
	/**
	 * Add one message to a turn when the request clearly matches a hidden skill, naming that
	 * skill and the file to read. Off turns the plugin into a pure, silent router.
	 */
	annotatePrompt: boolean;
	/** Print routing decisions to stderr. */
	debug: boolean;
}

/** The policy used when no config file exists, or for any field the file leaves out. */
export const DEFAULT_CONFIG: RouterConfig = {
	enabled: true,
	alwaysList: [
		"brainstorming",
		"systematic-debugging",
		"test-driven-development",
		"verification-before-completion",
		"writing-plans",
	],
	alwaysListPatterns: [],
	alwaysHide: [],
	listAllBelow: 12,
	maxSearchResults: 5,
	aliases: {},
	annotatePrompt: true,
	debug: false,
};

/** Locate the config file: `PI_SKILL_LAZY_CONFIG` wins, otherwise `<agentDir>/skill-lazy.json`. */
/**
 * Locate the config file: `PI_SKILL_LAZY_CONFIG` wins, otherwise `<agentDir>/skill-lazy.json`.
 * An override is expanded (`~`) and made absolute, so it means the same file from any cwd.
 */
export function resolveConfigPath(agentDir: string): string {
	const override = process.env["PI_SKILL_LAZY_CONFIG"];
	if (!override || override.length === 0) return join(agentDir, "skill-lazy.json");
	// Left alone, `~/x.json` is a literal directory called `~` and `x.json` is whatever the cwd
	// happens to be: the first writes a stray folder, the second silently reads nothing.
	const expanded = override === "~" ? homedir() : override.startsWith("~/") ? join(homedir(), override.slice(2)) : override;
	return resolve(expanded);
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isAliasMap(value: unknown): value is Record<string, string[]> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	return Object.values(value as Record<string, unknown>).every(isStringArray);
}

/**
 * Merge a parsed config file over {@link DEFAULT_CONFIG}.
 *
 * Arrays are replaced wholesale (never concatenated); `aliases` is merged key by key,
 * with the user's key winning over a default key of the same name. Unknown keys are
 * ignored silently. Fields with the wrong shape keep their default and are named in
 * `warnings`, which is worth saying out loud: the rest of the file did take effect.
 */
export function mergeConfig(user: unknown, warnings: string[] = []): RouterConfig {
	const merged: RouterConfig = { ...DEFAULT_CONFIG, aliases: { ...DEFAULT_CONFIG.aliases } };
	if (user === null || typeof user !== "object" || Array.isArray(user)) {
		if (user !== undefined) warnings.push("config root must be a JSON object");
		return merged;
	}
	const source = user as Record<string, unknown>;

	const takeBoolean = (key: "enabled" | "debug" | "annotatePrompt") => {
		const value = source[key];
		if (value === undefined) return;
		if (typeof value === "boolean") merged[key] = value;
		else warnings.push(`${key} must be a boolean`);
	};
	const takeStrings = (key: "alwaysList" | "alwaysListPatterns" | "alwaysHide") => {
		const value = source[key];
		if (value === undefined) return;
		if (isStringArray(value)) merged[key] = value;
		else warnings.push(`${key} must be an array of strings`);
	};
	const takeNumber = (key: "listAllBelow" | "maxSearchResults", minimum: number) => {
		const value = source[key];
		if (value === undefined) return;
		if (typeof value === "number" && Number.isInteger(value) && value >= minimum) merged[key] = value;
		else warnings.push(`${key} must be an integer of at least ${minimum}`);
	};

	takeBoolean("enabled");
	takeBoolean("annotatePrompt");
	takeBoolean("debug");
	takeStrings("alwaysList");
	takeStrings("alwaysListPatterns");
	takeStrings("alwaysHide");
	takeNumber("listAllBelow", 0);
	takeNumber("maxSearchResults", 1);

	if (source["aliases"] !== undefined) {
		if (isAliasMap(source["aliases"])) {
			merged.aliases = { ...merged.aliases, ...source["aliases"] };
		} else {
			warnings.push("aliases must map strings to arrays of strings");
		}
	}

	return merged;
}

/**
 * Read and merge a config file. Never throws: a missing file is silent (defaults are the
 * whole policy), a broken file falls back to defaults and reports through `error`.
 */
export function loadConfig(path: string): { config: RouterConfig; error?: string } {
	if (!existsSync(path)) return { config: mergeConfig(undefined) };

	let parsed: unknown;
	try {
		// A BOM is legal in a text file and fatal for JSON.parse, so drop it first.
		parsed = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
	} catch (error) {
		return { config: mergeConfig(undefined), error: `${path}: ${(error as Error).message}` };
	}

	const warnings: string[] = [];
	const config = mergeConfig(parsed, warnings);
	return warnings.length > 0 ? { config, error: `${path}: ${warnings.join("; ")}` } : { config };
}

/** Write the default policy to `path`, creating parent directories. An existing file is left alone. */
export function writeDefaultConfig(path: string): void {
	if (existsSync(path)) return;
	mkdirSync(dirname(path), { recursive: true });
	const body = { ...DEFAULT_CONFIG, _readme: "See https://github.com/wrm244/pi-skill-lazy#configuration" };
	writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}