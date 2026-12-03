import { existsSync } from "node:fs";
import { effectiveAliases } from "./aliases.ts";
import { byText } from "./catalog.ts";
import { writeDefaultConfig } from "./config.ts";
import { renderDoctor } from "./doctor.ts";
import { searchSkills } from "./search.ts";
import { currentCatalog, type RouterState } from "./state.ts";

/** Everything a command needs, injected so the handlers stay testable. */
export interface CommandDeps {
	state: RouterState;
	/** Re-read the config file and rebuild the derived state. */
	reloadConfig(): void;
}

const DESCRIPTION_WIDTH = 70;

function truncate(text: string): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= DESCRIPTION_WIDTH ? single : `${single.slice(0, DESCRIPTION_WIDTH - 1)}…`;
}

/** How many skills one `/skills` listing prints before it points at search instead. */
const MAX_SUMMARY_NAMES = 120;

/** Every skill, with `*` marking the ones the prompt already lists. */
export function handleSkillsSummary(deps: CommandDeps): string {
	const { state } = deps;
	const catalog = currentCatalog(state);
	if (!catalog || catalog.all.length === 0) return "No skills are installed in this agent directory.";

	const listedNames = new Set(catalog.listed.map((skill) => skill.name));
	const header = `${catalog.all.length} skills: ${catalog.listed.length} listed in the prompt, ${catalog.hidden.length} hidden by skill-lazy. "*" marks a listed skill.\n/skills search <query> · /skills stats · /skills doctor · /skills reload · /skills init`;

	let shown = 0;
	const groups: string[] = [];
	for (const group of catalog.groups) {
		if (shown >= MAX_SUMMARY_NAMES) break;
		const lines: string[] = [];
		for (const skill of group.skills) {
			if (shown >= MAX_SUMMARY_NAMES) break;
			const star = listedNames.has(skill.name) ? "*" : " ";
			lines.push(`${star} ${skill.name} — ${truncate(skill.description)}`);
			shown++;
		}
		if (lines.length === 0) continue;
		groups.push(`${group.source} (${group.skills.length})\n${lines.join("\n")}`);
	}
	const rest = catalog.all.length - shown;
	if (rest > 0) groups.push(`(+${rest} more — /skills search <query> narrows this list.)`);

	return [header, ...groups].join("\n\n");
}

/** Ranked matches for a free-text query, hidden skills included. */
export function handleSkillsSearch(deps: CommandDeps, query: string): string {
	const text = query.trim();
	if (text.length === 0) return "Usage: /skills search <query>";
	const { state } = deps;
	const catalog = currentCatalog(state);
	if (!catalog || catalog.all.length === 0) return "No skills are installed in this agent directory.";

	const hits = searchSkills(catalog.all, text, {
		max: Math.min(20, Math.max(1, state.config.maxSearchResults)),
		aliases: effectiveAliases(state.config.aliases),
		tagsOf: (skill) => state.tags.get(skill),
	});
	if (hits.length === 0) return `No skill matched "${text}". /skills lists every skill name.`;

	return hits.map((hit) => `- ${hit.skill.name} — ${hit.skill.filePath} — ${truncate(hit.skill.description)}`).join("\n");
}

/** What the router is doing right now. */
export function handleSkillsStats(deps: CommandDeps): string {
	const { state } = deps;
	const catalog = currentCatalog(state);
	const lines = [
		`config: ${state.configPath}${state.configError ? ` (rejected: ${state.configError})` : ""}`,
		`skills: ${catalog?.all.length ?? state.skills.length} total`,
		`listed in prompt: ${catalog?.listed.length ?? "?"}`,
		`hidden behind the skill tool: ${catalog?.hidden.length ?? "?"}`,
		`listAllBelow: ${state.config.listAllBelow}${catalog?.degenerate ? " (degenerate: everything is listed)" : ""}`,
	];
	const loaded = [...state.loaded.entries()].sort(([left], [right]) => byText(left, right));
	lines.push(
		loaded.length === 0
			? "loaded through the skill tool: none yet"
			: `loaded through the skill tool: ${loaded.map(([name, count]) => `${name}×${count}`).join(", ")}`,
	);
	return lines.join("\n");
}

/** Re-read the config file and report the new split. */
export function handleSkillsReload(deps: CommandDeps): string {
	deps.reloadConfig();
	const catalog = currentCatalog(deps.state);
	return `Reloaded ${deps.state.configPath}: ${catalog?.listed.length ?? "?"} listed, ${catalog?.hidden.length ?? "?"} hidden.`;
}

/** Write a commented-by-convention config file, never overwriting one. */
export function handleSkillsInit(deps: CommandDeps): string {
	// The path the session actually reads from, so `PI_SKILL_LAZY_CONFIG` is honoured too.
	const path = deps.state.configPath;
	if (existsSync(path)) return `${path} already exists; left untouched. Edit it, then /skills reload.`;
	writeDefaultConfig(path);
	return `Wrote ${path}. Edit it, then /skills reload.`;
}

/** Split `/skills <sub> <rest>` into its parts, defaulting to the summary. */
export function parseSkillsCommand(args: string): { subcommand: string; rest: string } {
	const trimmed = args.trim();
	if (trimmed.length === 0) return { subcommand: "summary", rest: "" };
	const [head = "", ...rest] = trimmed.split(/\s+/);
	return { subcommand: head.toLowerCase(), rest: rest.join(" ") };
}

/** Run one `/skills` invocation and return the text to show. */
export function runSkillsCommand(deps: CommandDeps, args: string): string {
	const { subcommand, rest } = parseSkillsCommand(args);
	switch (subcommand) {
		case "summary":
			return handleSkillsSummary(deps);
		case "search":
			return handleSkillsSearch(deps, rest);
		case "stats":
			return handleSkillsStats(deps);
		case "reload":
			return handleSkillsReload(deps);
		case "init":
			return handleSkillsInit(deps);
		case "doctor":
			return renderDoctor(deps.state);
		default:
			return `Unknown subcommand "${subcommand}". Try /skills, /skills search <query>, /skills stats, /skills doctor, /skills reload, /skills init.`;
	}
}