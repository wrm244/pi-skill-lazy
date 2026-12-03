import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { runSkillsCommand, type CommandDeps } from "../src/commands.ts";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.ts";
import { createState } from "../src/state.ts";

function makeSkill(name: string, description: string, source = "user"): Skill {
	return {
		name,
		description,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

const brainstorming = makeSkill("brainstorming", "Ask questions before building anything.");
const xlsx = makeSkill("xlsx", "Create and edit spreadsheets.");
const fillers = Array.from({ length: 12 }, (_, index) => makeSkill(`filler-${index}`, "Unrelated helper.", "project"));

function makeDeps(overrides: { configPath?: string; skills?: Skill[] } = {}): CommandDeps & {
	setSkills(skills: Skill[]): void;
} {
	const configPath = overrides.configPath ?? "/tmp/skill-router.json";
	let state = createState({ ...DEFAULT_CONFIG, alwaysList: ["brainstorming"] }, configPath);
	state.skills = overrides.skills ?? [brainstorming, xlsx, ...fillers];
	const deps: CommandDeps = {
		get state() {
			return state;
		},
		reloadConfig() {
			state = createState(loadConfig(configPath).config, configPath);
			state.skills = [brainstorming, xlsx, ...fillers];
		},
	};
	return Object.assign(deps, {
		setSkills(skills: Skill[]) {
			state.skills = skills;
			state.catalog = undefined;
		},
	});
}

describe("/skills", () => {
	it("lists every skill and stars the always-listed ones", () => {
		const out = runSkillsCommand(makeDeps(), "");
		for (const skill of [brainstorming, xlsx, ...fillers]) expect(out).toContain(skill.name);
		expect(out).toMatch(/\* brainstorming/);
		expect(out).not.toMatch(/\* xlsx/);
		expect(out).toContain("skills:");
		expect(out).toContain("hidden");
	});

	it("searches across languages from the chat window", () => {
		expect(runSkillsCommand(makeDeps(), "search 表格")).toContain("xlsx");
	});

	it("explains itself when the query is missing", () => {
		expect(runSkillsCommand(makeDeps(), "search")).toContain("/skills search <query>");
	});

	it("reports what the router loaded", () => {
		const deps = makeDeps();
		deps.state.loaded.set("xlsx", 2);
		const out = runSkillsCommand(deps, "stats");
		expect(out).toContain("xlsx×2");
		expect(out).toContain("listAllBelow");
	});

	it("picks up a config change on reload", () => {
		const dir = mkdtempSync(join(tmpdir(), "skill-router-cmd-"));
		const configPath = join(dir, "skill-router.json");
		writeFileSync(configPath, JSON.stringify({ alwaysList: ["xlsx"] }), "utf8");
		const deps = makeDeps({ configPath });
		expect(runSkillsCommand(deps, "reload")).toContain("Reloaded");
		const out = runSkillsCommand(deps, "");
		expect(out).toMatch(/\* xlsx/);
		expect(out).not.toMatch(/\* brainstorming/);
	});

	it("writes a config that loads again", () => {
		const path = join(mkdtempSync(join(tmpdir(), "skill-router-init-")), "skill-router.json");
		const out = runSkillsCommand(makeDeps({ configPath: path }), "init");
		expect(out).toContain("Wrote");
		const written = loadConfig(path);
		expect(written.error).toBeUndefined();
		expect(written.config.alwaysList).toEqual(DEFAULT_CONFIG.alwaysList);
		expect(JSON.parse(readFileSync(path, "utf8"))._readme).toBeTruthy();
	});

	it("writes to the configured path even when the agent dir differs", () => {
		const base = mkdtempSync(join(tmpdir(), "skill-router-override-"));
		const path = join(base, "custom.json");
		const out = runSkillsCommand(makeDeps({ configPath: path }), "init");
		expect(out).toContain(path);
		expect(loadConfig(path).error).toBeUndefined();
	});

	it("never overwrites an existing config", () => {
		const path = join(mkdtempSync(join(tmpdir(), "skill-router-keep-")), "skill-router.json");
		writeFileSync(path, '{"enabled":false}', "utf8");
		const out = runSkillsCommand(makeDeps({ configPath: path }), "init");
		expect(out).toContain("already exists");
		expect(readFileSync(path, "utf8")).toBe('{"enabled":false}');
	});

	it("rejects an unknown subcommand with the list of real ones", () => {
		const out = runSkillsCommand(makeDeps(), "delete");
		expect(out).toContain('Unknown subcommand "delete"');
		expect(out).toContain("/skills search <query>");
	});
});