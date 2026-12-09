import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { applyRouting } from "../src/apply.ts";
import { parseSkillsCommand, runSkillsCommand, type CommandDeps } from "../src/commands.ts";
import { loadConfig, resolveConfigPath } from "../src/config.ts";
import { readPluginVersion, versionLine } from "../src/doctor.ts";
import { buildPromptHint } from "../src/hint.ts";
import { fetchLatestVersion } from "../src/latest.ts";
import {
	routingCountsFromPrompt,
	TOOL_DESCRIPTION,
	TOOL_PROMPT_GUIDELINES,
	TOOL_PROMPT_SNIPPET,
} from "../src/prompt.ts";
import { renderStartupNotice, STARTUP_TAG } from "../src/section.ts";
import { hasCustomEntry } from "../src/session.ts";
import { createState, invalidateCatalog, seedSkills, type RouterState } from "../src/state.ts";
import { executeSkillTool, skillToolParameters, type SkillToolParams } from "../src/tool.ts";

/** Custom entry type for the `/skills` listing, rendered in the transcript. */
const ENTRY_TYPE = "skill-lazy-list";

/** Custom entry type for the one-line banner that says where the hidden skills went. */
const STARTUP_TYPE = "skill-lazy-startup";

const SUBCOMMANDS = ["search", "stats", "doctor", "reload", "init"];

/**
 * Pi's agent directory, the same one `--agent-dir` and `PI_CODING_AGENT_DIR` point at.
 *
 * Read on every call, never cached: `--agent-dir` sets the variable while the process is
 * already running, and a `~` in the value is the user's home, not a directory named `~`.
 */
function agentDir(): string {
	const override = process.env["PI_CODING_AGENT_DIR"];
	const raw = override && override.length > 0 ? override : join(homedir(), ".pi", "agent");
	return resolve(raw.startsWith("~") ? join(homedir(), raw.slice(1)) : raw);
}

export default function skillRouter(pi: ExtensionAPI): void {
	let state: RouterState | undefined;
	/** The startup banner is posted once per session, as soon as the session opens. */
	let startupShown = false;
	/** Hidden skills already hinted in this session, so the same tip is not repeated. */
	const hinted = new Set<string>();

	const ensure = (warn?: (message: string) => void): RouterState => {
		if (state) return state;
		const configPath = resolveConfigPath(agentDir());
		const { config, error } = loadConfig(configPath);
		if (error && warn) warn(error);
		state = createState(config, configPath);
		if (error) state.configError = error;
		return state;
	};

	// The tool has to be declared before any event fires and `defaultActive` is fixed at
	// declaration, so the config is read here instead of on the first turn: with `enabled: false`
	// the tool has to stay out of the prompt rather than advertise a router that will not answer.
	const declared = ensure();

	pi.registerTool({
		name: "skill",
		label: "Skill Router",
		defaultActive: declared.config.enabled,
		description: TOOL_DESCRIPTION,
		promptSnippet: TOOL_PROMPT_SNIPPET,
		promptGuidelines: TOOL_PROMPT_GUIDELINES,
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

	// A `--tools` / `--exclude-tools` choice outranks config. The live tool set can only be read
	// once an event fires — calling an action method during extension loading throws — so observe
	// it on the first command or session and compare it with the config `defaultActive` used.
	let toolManagedByConfig: boolean | undefined;
	const observeToolState = (): void => {
		if (toolManagedByConfig !== undefined) return;
		toolManagedByConfig = declared.config.enabled === pi.getActiveTools().includes("skill");
	};
	const syncToolActive = (enabled: boolean): void => {
		if (!toolManagedByConfig) return;
		const active = pi.getActiveTools();
		if (enabled && !active.includes("skill")) pi.setActiveTools([...active, "skill"]);
		else if (!enabled && active.includes("skill")) pi.setActiveTools(active.filter((name) => name !== "skill"));
	};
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
		const text = typeof data?.text === "string" ? data.text : `${STARTUP_TAG} routing is active.`;
		// The banner is laid out like the host's own `[Extensions]` panel: a heading at the left
		// margin, then indented body lines. `Text` pads a column on each side by default, which
		// would leave the heading one column right of every panel above it, so the padding is off.
		const [heading = "", ...body] = text.split("\n");
		const title = heading.startsWith(STARTUP_TAG)
			? `${theme.fg("mdHeading", STARTUP_TAG)}${theme.fg("dim", heading.slice(STARTUP_TAG.length))}`
			: theme.fg("dim", heading);
		const lines = [title, ...body.map((line) => theme.fg("dim", line))];
		return new Text(lines.join("\n"), 0, 0);
	});

	pi.registerCommand("skills", {
		description: "List every skill, search them, show stats or a diagnostic report, reload or write the config",
		getArgumentCompletions: (prefix) =>
			SUBCOMMANDS.filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value })),
		handler: async (args, ctx) => {
			observeToolState();
			const deps: CommandDeps = {
				get state() {
					return ensure();
				},
				reloadConfig() {
					const current = ensure();
					const { config, error } = loadConfig(resolveConfigPath(agentDir()));
					if (error) ctx.ui.notify(`skill-lazy: ${error}`, "warning");
					current.config = config;
					current.configPath = resolveConfigPath(agentDir());
					current.configError = error;
					// `state.skills` still holds the list the host gave us, so the next turn
					// partitions the real catalog again instead of this plugin's own output.
					invalidateCatalog(current);
					hinted.clear();
					syncToolActive(config.enabled);
				},
			};
			// A command can arrive before the first prompt; take the host's list so the counts are real.
			const promptOptions = ctx.getSystemPromptOptions?.();
			if (promptOptions?.skills) seedSkills(deps.state, promptOptions.skills);
			const { subcommand } = parseSkillsCommand(args);
			deps.state.toolActive = pi.getActiveTools().includes("skill");
			let text = runSkillsCommand(deps, args);
			if (subcommand === "doctor") {
				text += `\n${versionLine(readPluginVersion(), await fetchLatestVersion("pi-skill-lazy"))}`;
			}
			if (ctx.hasUI) pi.appendEntry(ENTRY_TYPE, { text });
			// Headless runs (`pi -p "/skills stats"`) have no transcript to append to and no
			// toast to show, so the answer goes where a script can read it.
			else process.stdout.write(`${text}\n`);
		},
	});

	pi.on("session_start", (_event, ctx) => {
		observeToolState();
		// A new session may have a new config file; drop everything derived from the old one.
		state = undefined;
		startupShown = false;
		hinted.clear();
		const current = ensure((message) => ctx.ui.notify(`skill-lazy: ${message}`, "warning"));
		syncToolActive(current.config.enabled);

		// Entries outlive this plugin's own state: a resumed, forked or reloaded session still
		// shows the banner it opened with, and a second one would only repeat it.
		if (hasCustomEntry(ctx.sessionManager.getEntries(), STARTUP_TYPE)) {
			startupShown = true;
			return;
		}
		if (!ctx.hasUI || !current.config.enabled) return;
		// A `--tools` / `--exclude-tools` run leaves nothing behind the banner's promise.
		if (!pi.getActiveTools().includes("skill")) return;
		// No `systemPromptOptions` this early, so the split is read back from the prompt the host
		// has already built. When that lists no skills there is nothing to say yet, and the first
		// turn posts the banner from the real catalog instead.
		const counts = routingCountsFromPrompt(ctx.getSystemPrompt(), current.config);
		if (!counts) return;
		startupShown = true;
		pi.appendEntry(STARTUP_TYPE, { text: renderStartupNotice(counts.listed, counts.hidden) });
	});

	pi.on("before_agent_start", (event, ctx) => {
		const current = ensure((message) => ctx.ui.notify(`skill-lazy: ${message}`, "warning"));
		const prompt = event.messageType === "user" ? event.prompt : "";
		// A `--tools` / `--exclude-tools` run can leave the tool undeclared, and a prompt that tells
		// the model to call a tool it does not have is worse than listing every skill.
		const toolActive = pi.getActiveTools().includes("skill");
		current.toolActive = toolActive;
		const catalog = applyRouting(current, event.systemPromptOptions, toolActive);

		if (catalog && ctx.hasUI && !startupShown) {
			startupShown = true;
			pi.appendEntry(STARTUP_TYPE, {
				text: renderStartupNotice(catalog.listed.length, catalog.hidden.length),
			});
		}
		if (current.config.debug) {
			process.stderr.write(
				`[skill-lazy] listed=${catalog?.listed.length ?? "disabled"} hidden=${catalog?.hidden.length ?? "disabled"}\n`,
			);
		}

		// A model that never decides to search still reads a message aimed at its turn, so the
		// likely skill is named once per session instead of only promised in the prompt.
		const hint = toolActive ? buildPromptHint(current, prompt) : undefined;
		if (!hint || hinted.has(hint.skillName)) return;
		hinted.add(hint.skillName);
		if (current.config.debug) process.stderr.write(`[skill-lazy] hint=${hint.skillName}\n`);
		return {
			message: {
				customType: "skill-lazy-hint",
				content: [{ type: "text", text: hint.text }],
				display: false,
			},
		};
	});
}