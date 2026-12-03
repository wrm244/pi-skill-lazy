import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { applyRouting } from "../src/apply.ts";
import { parseSkillsCommand, runSkillsCommand, type CommandDeps } from "../src/commands.ts";
import { loadConfig, resolveConfigPath } from "../src/config.ts";
import { readPluginVersion, versionLine } from "../src/doctor.ts";
import { fetchLatestVersion } from "../src/latest.ts";
import { renderStartupNotice } from "../src/section.ts";
import { createState, seedSkills, type RouterState } from "../src/state.ts";
import { executeSkillTool, skillToolParameters, type SkillToolParams } from "../src/tool.ts";

/** Custom entry type for the `/skills` listing, rendered in the transcript. */
const ENTRY_TYPE = "skill-lazy-list";

/** Custom entry type for the one-line banner that says where the hidden skills went. */
const STARTUP_TYPE = "skill-lazy-startup";

const SUBCOMMANDS = ["search", "stats", "doctor", "reload", "init"];

/** Pi's agent directory, the same one `--agent-dir` and `PI_CODING_AGENT_DIR` point at. */
function agentDir(): string {
	const override = process.env["PI_CODING_AGENT_DIR"];
	return override && override.length > 0 ? override : join(homedir(), ".pi", "agent");
}

export default function skillRouter(pi: ExtensionAPI): void {
	let state: RouterState | undefined;
	/** Warn once per session that the always-listed names matched nothing. */
	let forcedWarned = false;
	/** The startup banner is posted once per session, after the first catalog exists. */
	let startupShown = false;
	const configPath = resolveConfigPath(agentDir());

	const ensure = (warn?: (message: string) => void): RouterState => {
		if (state) return state;
		const { config, error } = loadConfig(configPath);
		if (error && warn) warn(error);
		state = createState(config, configPath);
		if (error) state.configError = error;
		return state;
	};

	pi.registerTool({
		name: "skill",
		label: "Skill Router",
		description: "Find and locate installed skills that are not listed in the system prompt.",
		promptSnippet: "skill — search, list, or locate an installed skill that is not listed in this prompt",
		promptGuidelines: [
			'Call the skill tool with action "search" when a task might match a skill that is not listed in this prompt.',
			'Use action "list" when you do not know what to search for and want every installed skill name.',
			'Search and load a skill before starting work it covers, rather than working from memory.',
			'Never guess a skill\'s contents from its name: use action "load", then read the returned file.',
		],
		parameters: skillToolParameters,
		async execute(_toolCallId, params) {
			// The host validates arguments against the schema before this runs, so the cast only
			// restores the literal types TypeBox's Static cannot read from the pi-ai enum.
			const result = executeSkillTool(ensure(), params as SkillToolParams);
			return {
				content: [{ type: "text" as const, text: result.text }],
				details: { text: result.text },
				...(result.isError ? { isError: true } : {}),
			};
		},
	});
	pi.registerEntryRenderer<{ text: string }>(ENTRY_TYPE, (entry, { expanded }, theme) => {
		// Session files outlive code: an entry from an older version may lack `text`.
		const data = entry.data as { text?: unknown } | undefined;
		const text = typeof data?.text === "string" ? data.text : "No skill list available.";
		const box = new Box(1, 1, (fill) => theme.bg("customMessageBg", fill));
		box.addChild(new Text(text));
		if (expanded) box.addChild(new Text(theme.fg("dim", "Tip: /skills search <query> narrows this list.")));
		return box;
	});

	pi.registerEntryRenderer<{ text: string }>(STARTUP_TYPE, (entry, _options, theme) => {
		const data = entry.data as { text?: unknown } | undefined;
		const text = typeof data?.text === "string" ? data.text : "[skill-lazy] routing is active.";
		const body = text.startsWith("[skill-lazy] ") ? text.slice("[skill-lazy] ".length) : text;
		return new Text(`${theme.fg("mdHeading", "[skill-lazy]")} ${theme.fg("dim", body)}`);
	});

	pi.registerCommand("skills", {
		description: "List every skill, search them, show stats or a diagnostic report, reload or write the config",
		getArgumentCompletions: (prefix) =>
			SUBCOMMANDS.filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value })),
		handler: async (args, ctx) => {
			const deps: CommandDeps = {
				get state() {
					return ensure();
				},
				reloadConfig() {
					const current = ensure();
					const { config, error } = loadConfig(configPath);
					if (error) ctx.ui.notify(`skill-lazy: ${error}`, "warning");
					current.config = config;
					current.configError = error;
					current.catalog = undefined;
					current.tags.clear();
					forcedWarned = false;
				},
			};
			// A command can arrive before the first prompt; take the host's list so the counts are real.
			const promptOptions = ctx.getSystemPromptOptions?.();
			if (promptOptions?.skills) seedSkills(deps.state, promptOptions.skills);
			const { subcommand } = parseSkillsCommand(args);
			let text = runSkillsCommand(deps, args);
			if (subcommand === "doctor") {
				text += `\n${versionLine(readPluginVersion(), await fetchLatestVersion("pi-skill-lazy"))}`;
			}
			if (ctx.hasUI) pi.appendEntry(ENTRY_TYPE, { text });
			else ctx.ui.notify(text, "info");
		},
	});

	pi.on("session_start", (_event, ctx) => {
		// A new session may have a new config file; drop everything derived from the old one.
		state = undefined;
		forcedWarned = false;
		startupShown = false;
		ensure((message) => ctx.ui.notify(`skill-lazy: ${message}`, "warning"));
	});

	pi.on("before_agent_start", (event, ctx) => {
		const current = ensure((message) => ctx.ui.notify(`skill-lazy: ${message}`, "warning"));
		const catalog = applyRouting(current, event.systemPromptOptions);

		if (catalog && ctx.hasUI && !startupShown) {
			startupShown = true;
			pi.appendEntry(STARTUP_TYPE, {
				text: renderStartupNotice(catalog.listed.length, catalog.hidden.length),
			});
		}
		if (catalog?.forcedListed && !forcedWarned) {
			forcedWarned = true;
			ctx.ui.notify(
				`skill-lazy: none of alwaysList is installed; kept "${catalog.forcedListed.name}" in the prompt so the model still sees a skill.`,
				"warning",
			);
		}
		if (current.config.debug) {
			process.stderr.write(
				`[skill-lazy] listed=${catalog?.listed.length ?? "disabled"} hidden=${catalog?.hidden.length ?? "disabled"}\n`,
			);
		}
	});
}