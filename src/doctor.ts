import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderSkillSection } from "./section.ts";
import { currentCatalog, type RouterState } from "./state.ts";

/** The plugin's own manifest, so `/skills doctor` can report the version it is running. */
const PACKAGE_JSON = fileURLToPath(new URL("../package.json", import.meta.url));

/** Rough prompt cost estimate: four characters per token is close enough for this check. */
const CHARS_PER_TOKEN = 4;

/** Read the version out of the installed `package.json`, or `"unknown"` when it is missing. */
export function readPluginVersion(): string {
	try {
		const manifest = JSON.parse(readFileSync(PACKAGE_JSON, "utf8")) as { version?: unknown };
		return typeof manifest.version === "string" ? manifest.version : "unknown";
	} catch {
		return "unknown";
	}
}

/** Say whether the installed copy is the newest one on npm. */
export function versionLine(installed: string, latest: string | undefined): string {
	if (latest === undefined) return "published: could not be read (offline?)";
	if (latest === installed) return `published: ${latest} (up to date)`;
	return `published: ${latest} (installed ${installed} — run "pi update npm:pi-skill-lazy")`;
}

/** Why routing is not changing the prompt, when it is not. */
function routingState(state: RouterState, catalog: ReturnType<typeof currentCatalog>): string {
	if (!state.config.enabled) return "inactive (disabled in config)";
	if (state.toolActive === false) return "inactive (the skill tool is not active: check --tools / --exclude-tools)";
	if (!catalog) return "inactive (no skills loaded yet)";
	if (catalog.degenerate) {
		return `inactive (nothing to hide: ${catalog.all.length} skills, listAllBelow ${state.config.listAllBelow})`;
	}
	return "active";
}

/**
 * Everything needed to tell a working install from a broken one: the version that loaded,
 * the config that was read, the split that came out, and how big the extra prompt section is.
 */
export function renderDoctor(state: RouterState): string {
	const catalog = currentCatalog(state);
	const configState = state.configError
		? `rejected: ${state.configError}`
		: existsSync(state.configPath)
			? "read"
			: "missing, built-in defaults in use";
	const hidden = catalog?.hidden ?? [];
	const section = hidden.length > 0 ? renderSkillSection(hidden) : "";
	const tokens = Math.round(section.length / CHARS_PER_TOKEN);

	const lines = [
		"/skills doctor",
		`plugin: ${readPluginVersion()}`,
		`config: ${state.configPath} (${configState})`,
		`enabled: ${state.config.enabled ? "yes" : "no"}`,
		`skills: ${catalog?.all.length ?? state.skills.length} installed`,
		`listed in prompt: ${catalog?.listed.length ?? "?"}`,
		`hidden behind the skill tool: ${hidden.length}`,
		`prompt section: ${section.length} chars (about ${tokens} tokens)`,
		`routing: ${routingState(state, catalog)}`,
	];
	if (catalog?.promoted && catalog.promoted.length > 0) {
		lines.push(
			`promoted: none of alwaysList is installed, so ${catalog.promoted.map((skill) => `"${skill.name}"`).join(", ")} kept the prompt non-empty`,
		);
	}
	return lines.join("\n");
}