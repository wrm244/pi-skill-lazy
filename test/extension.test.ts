import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, Skill } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import skillRouter from "../extensions/skill-lazy.ts";

const ALWAYS = [
	"brainstorming",
	"systematic-debugging",
	"test-driven-development",
	"verification-before-completion",
	"writing-plans",
];
const FILLERS = Array.from({ length: 15 }, (_, index) => `filler-${index}`);
const NAMES = [...ALWAYS, ...FILLERS];

function makeSkill(name: string): Skill {
	return {
		name,
		description: `${name} does something useful`,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

/** A prompt shaped like the host's `formatSkillsForPrompt` writes it. */
function hostPrompt(names: string[]): string {
	const skills = names
		.map((name) => `  <skill>\n    <name>${name}</name>\n    <description>${name} helps</description>\n    <location>/skills/${name}/SKILL.md</location>\n  </skill>`)
		.join("\n");
	return `The following skills provide specialized instructions.\n\n<available_skills>\n${skills}\n</available_skills>`;
}

interface Appended {
	customType: string;
	data: unknown;
}

function harness(activeTools: string[] = ["read", "skill"]) {
	const appended: Appended[] = [];
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const tools: { name: string; defaultActive?: boolean }[] = [];
	const pi = {
		registerTool: (tool: { name: string; defaultActive?: boolean }) => tools.push(tool),
		registerEntryRenderer: () => {},
		registerCommand: () => {},
		on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, handler),
		appendEntry: (customType: string, data: unknown) => appended.push({ customType, data }),
		getActiveTools: () => activeTools,
	} as unknown as ExtensionAPI;
	skillRouter(pi);
	const start = (event: Record<string, unknown>, ctx: Record<string, unknown>) => handlers.get("session_start")!(event, ctx);
	const turn = (event: Record<string, unknown>, ctx: Record<string, unknown>) =>
		handlers.get("before_agent_start")!(event, ctx);
	return { appended, tools, start, turn };
}

function ctxWith(prompt: string, entries: unknown[] = []): Record<string, unknown> {
	return {
		ui: { notify: vi.fn() },
		hasUI: true,
		getSystemPrompt: () => prompt,
		sessionManager: { getEntries: () => entries },
	};
}

function turnEvent(): Record<string, unknown> {
	return {
		messageType: "user",
		prompt: "hello",
		systemPromptOptions: { skills: NAMES.map(makeSkill), sections: {} },
	};
}

const banners = (appended: Appended[]): string[] =>
	appended.filter((entry) => entry.customType === "skill-lazy-startup").map((entry) => (entry.data as { text: string }).text);

let configDir: string;

beforeEach(() => {
	configDir = mkdtempSync(join(tmpdir(), "skill-lazy-ext-"));
	writeFileSync(join(configDir, "config.json"), "{}");
	process.env["PI_SKILL_LAZY_CONFIG"] = join(configDir, "config.json");
});

afterEach(() => {
	delete process.env["PI_SKILL_LAZY_CONFIG"];
	rmSync(configDir, { recursive: true, force: true });
});

describe("startup banner", () => {
	it("is posted when the session opens, before anything is typed", async () => {
		const { appended, start } = harness();
		await start({ reason: "startup" }, ctxWith(hostPrompt(NAMES)));
		expect(banners(appended)).toEqual([
			"[skill-lazy] 5 skills stay in the prompt; the other 15 of 20 are behind the skill tool. /skills lists all, /skills search <query> finds one.",
		]);
	});

	it("is not posted a second time by the first turn", async () => {
		const { appended, start, turn } = harness();
		const ctx = ctxWith(hostPrompt(NAMES));
		await start({ reason: "startup" }, ctx);
		await turn(turnEvent(), ctx);
		expect(banners(appended)).toHaveLength(1);
	});

	it("stays quiet when the session already carries one", async () => {
		const { appended, start, turn } = harness();
		const ctx = ctxWith(hostPrompt(NAMES), [{ type: "custom", customType: "skill-lazy-startup", data: { text: "old" } }]);
		await start({ reason: "resume" }, ctx);
		await turn(turnEvent(), ctx);
		expect(banners(appended)).toEqual([]);
	});

	it("falls back to the first turn when the prompt lists no skills", async () => {
		const { appended, start, turn } = harness();
		const ctx = ctxWith("You are a coding agent.");
		await start({ reason: "startup" }, ctx);
		expect(banners(appended)).toEqual([]);
		await turn(turnEvent(), ctx);
		expect(banners(appended)).toHaveLength(1);
	});

	it("says nothing when the skill tool is not active", async () => {
		const { appended, start } = harness(["read"]);
		await start({ reason: "startup" }, ctxWith(hostPrompt(NAMES)));
		expect(banners(appended)).toEqual([]);
	});

	it("says nothing when routing is switched off", async () => {
		writeFileSync(join(configDir, "config.json"), JSON.stringify({ enabled: false }));
		const { appended, start, tools } = harness();
		await start({ reason: "startup" }, ctxWith(hostPrompt(NAMES)));
		expect(banners(appended)).toEqual([]);
		expect(tools[0]?.defaultActive).toBe(false);
	});
});
