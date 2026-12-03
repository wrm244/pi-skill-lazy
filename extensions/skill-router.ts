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
	const configPath = resolveConfigPath(agentDir());

	const ensure = (warn?: (message: string) => void): RouterState => {
		if (state) return state;
		const { config, error } = loadConfig(configPath);
		if (error && warn) warn(error);
		state = createState(config, configPath);
		return state;
	};

	pi.registerTool({
		name: "skill",
		label: "Skill Router",
		description: "Find and locate installed skills that are not listed in the system prompt.",
		promptSnippet: "skill — search, list, or locate an installed skill that is not listed above",
		promptGuidelines: [
			'Call the skill tool with action "search" when a task might match an unlisted skill (spreadsheets, documents, PDFs, diagrams, dart/flutter helpers).',
			'Never guess a skill\'s contents from its name: use action "load", then read the returned file.',
		],
		parameters: skillToolParameters,
		async execute(_toolCallId, params) {
			// TypeBox's Static cannot read the pi-ai enum schema, so the action arrives as unknown.
			const text = executeSkillTool(ensure(), params as SkillToolParams);
			return { content: [{ type: "text" as const, text }], details: { text } };
		},
	});
	pi.registerEntryRenderer<{ text: string }>(ENTRY_TYPE, (entry, { expanded }, theme) => {
		const data = entry.data as { text: string };
		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		box.addChild(new Text(data.text));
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
					current.catalog = undefined;
					current.tags.clear();
				},
				notify: (text) => ctx.ui.notify(text, "info"),
				agentDir: agentDir(),
			};
			const text = runSkillsCommand(deps, args);
			if (ctx.hasUI) pi.appendEntry(ENTRY_TYPE, { text });
			else ctx.ui.notify(text, "info");
		},
	});

	pi.on("session_start", (_event, ctx) => {
		// A new session may have a new config file; drop everything derived from the old one.
		state = undefined;
		ensure((message) => ctx.ui.notify(`skill-router: ${message}`, "warning"));
	});

	pi.on("before_agent_start", (event, _ctx) => {
		const current = ensure();
		if (current.config.debug) {
			const catalog = applyRouting(current, event.systemPromptOptions);
			process.stderr.write(
				`[skill-router] listed=${catalog?.listed.length ?? "?"} hidden=${catalog?.hidden.length ?? "?"}\n`,
			);
			return;
		}
		applyRouting(current, event.systemPromptOptions);
	});
}