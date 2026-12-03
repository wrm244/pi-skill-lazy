import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { applyRouting } from "../src/apply.ts";
import { runSkillsCommand, type CommandDeps } from "../src/commands.ts";
import { loadConfig, resolveConfigPath } from "../src/config.ts";
import { createState, type RouterState } from "../src/state.ts";
import { executeSkillTool, skillToolParameters, type SkillToolParams } from "../src/tool.ts";

/** Custom entry type for the `/skills` listing, rendered in the transcript. */
const ENTRY_TYPE = "skill-router-list";

const SUBCOMMANDS = ["search", "stats", "reload", "init"];

/** Pi's agent directory, the same one `--agent-dir` and `PI_CODING_AGENT_DIR` point at. */
function agentDir(): string {
	const override = process.env["PI_CODING_AGENT_DIR"];
	return override && override.length > 0 ? override : join(homedir(), ".pi", "agent");
}

export default function skillRouter(pi: ExtensionAPI): void {
	let state: RouterState | undefined;
	/** Warn once per session that the always-listed names matched nothing. */
	let forcedWarned = false;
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

	pi.registerCommand("skills", {
		description: "List every skill, search them, show router stats, reload or write the config",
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
					if (error) ctx.ui.notify(`skill-router: ${error}`, "warning");
					current.config = config;
					current.configError = error;
					current.catalog = undefined;
					current.tags.clear();
					forcedWarned = false;
				},
			};
			const text = runSkillsCommand(deps, args);
			if (ctx.hasUI) pi.appendEntry(ENTRY_TYPE, { text });
			else ctx.ui.notify(text, "info");
		},
	});

	pi.on("session_start", (_event, ctx) => {
		// A new session may have a new config file; drop everything derived from the old one.
		state = undefined;
		forcedWarned = false;
		ensure((message) => ctx.ui.notify(`skill-router: ${message}`, "warning"));
	});

	pi.on("before_agent_start", (event, ctx) => {
		const current = ensure((message) => ctx.ui.notify(`skill-router: ${message}`, "warning"));
		const catalog = applyRouting(current, event.systemPromptOptions);

		if (catalog?.forcedListed && !forcedWarned) {
			forcedWarned = true;
			ctx.ui.notify(
				`skill-router: none of alwaysList is installed; kept "${catalog.forcedListed.name}" in the prompt so the model still sees a skill.`,
				"warning",
			);
		}
		if (current.config.debug) {
			process.stderr.write(
				`[skill-router] listed=${catalog?.listed.length ?? "disabled"} hidden=${catalog?.hidden.length ?? "disabled"}\n`,
			);
		}
	});
}