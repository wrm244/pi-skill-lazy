import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { applyRouting } from "../src/apply.ts";
import { loadConfig, resolveConfigPath } from "../src/config.ts";
import { createState, type RouterState } from "../src/state.ts";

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