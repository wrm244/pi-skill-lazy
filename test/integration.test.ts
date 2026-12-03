import * as fs from "node:fs";
import { formatSkillsForPrompt } from "@earendil-works/pi-coding-agent";
import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { applyRouting } from "../src/apply.ts";
import { DEFAULT_CONFIG, type RouterConfig } from "../src/config.ts";
import { createState } from "../src/state.ts";

vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return {
		...actual,
		readFileSync: vi.fn(actual.readFileSync),
		openSync: vi.fn(actual.openSync),
		statSync: vi.fn(actual.statSync),
	};
});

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

const ALWAYS = DEFAULT_CONFIG.alwaysList;

/** 30 skills: the five always-listed ones plus fillers that stay hidden. */
function makeSkills(count = 30): Skill[] {
	const fillers = Array.from({ length: Math.max(0, count - ALWAYS.length) }, (_, index) => makeSkill(`filler-${index}`));
	return [...ALWAYS.map(makeSkill), ...fillers];
}

function makeEvent(skills: Skill[]) {
	return { systemPromptOptions: { skills: [...skills], sections: { preamble: "hello" } } as Record<string, unknown> };
}

function stateWith(config: Partial<RouterConfig> = {}) {
	return createState({ ...DEFAULT_CONFIG, ...config }, "/tmp/skill-lazy.json");
}

describe("applyRouting", () => {
	it("leaves only the always-listed skills in the prompt", () => {
		const event = makeEvent(makeSkills());
		applyRouting(stateWith(), event.systemPromptOptions);
		expect((event.systemPromptOptions.skills as Skill[]).map((skill) => skill.name)).toEqual(ALWAYS);
	});

	it("describes the hidden count and how to reach them", () => {
		const event = makeEvent(makeSkills());
		applyRouting(stateWith(), event.systemPromptOptions);
		const sections = event.systemPromptOptions.sections as Record<string, string>;
		expect(sections["skill_lazy"]).toContain("25 skills are installed but not listed here");
		expect(sections["skill_lazy"]).toContain('skill({action:"search"');
		expect(sections["preamble"]).toBe("hello");
	});

	it("stays out of the way when the list is too short to be worth routing", () => {
		const skills = [makeSkill("a"), makeSkill("b"), makeSkill("c")];
		const event = makeEvent(skills);
		const before = JSON.stringify(event);
		applyRouting(stateWith(), event.systemPromptOptions);
		expect(JSON.stringify(event)).toBe(before);
	});

	it("changes nothing on repeated calls", () => {
		const event = makeEvent(makeSkills());
		const state = stateWith();
		applyRouting(state, event.systemPromptOptions);
		const once = JSON.stringify(event);
		applyRouting(state, event.systemPromptOptions);
		applyRouting(state, event.systemPromptOptions);
		expect(JSON.stringify(event)).toBe(once);
		expect(state.catalog?.hidden).toHaveLength(25);
	});

	it("touches no files while composing the prompt", () => {
		const state = stateWith();
		applyRouting(state, makeEvent(makeSkills()).systemPromptOptions);
		applyRouting(state, makeEvent(makeSkills()).systemPromptOptions);
		expect(vi.mocked(fs.readFileSync)).not.toHaveBeenCalled();
		expect(vi.mocked(fs.openSync)).not.toHaveBeenCalled();
		expect(vi.mocked(fs.statSync)).not.toHaveBeenCalled();
	});

	it("still honours alwaysHide when nothing else would be hidden", () => {
		const skills = [makeSkill("xlsx"), makeSkill("a"), makeSkill("b")];
		const event = makeEvent(skills);
		applyRouting(stateWith({ alwaysList: [], alwaysHide: ["xlsx"] }), event.systemPromptOptions);
		expect((event.systemPromptOptions.skills as Skill[]).map((skill) => skill.name)).toEqual(["a", "b"]);
	});

	it("promotes one skill when alwaysList matches nothing installed", () => {
		const skills = Array.from({ length: 20 }, (_, index) => makeSkill(`filler-${index}`));
		const event = makeEvent(skills);
		const catalog = applyRouting(stateWith({ alwaysList: [], alwaysListPatterns: [] }), event.systemPromptOptions);
		expect(catalog?.listed).toHaveLength(1);
		expect(catalog?.forcedListed).toBeDefined();
		const sections = event.systemPromptOptions.sections as Record<string, string>;
		expect(sections["skill_lazy"]).toContain("19 skills are installed but not listed here");
	});

	it("leaves the host's own prompt formatter with only the routed skills", () => {
		const event = makeEvent(makeSkills());
		applyRouting(stateWith(), event.systemPromptOptions);
		const prompt = formatSkillsForPrompt(event.systemPromptOptions.skills as Skill[]);
		for (const name of ALWAYS) expect(prompt).toContain(`<name>${name}</name>`);
		expect(prompt).not.toContain("filler-0");
	});

	it("leaves the options untouched when disabled", () => {
		const event = makeEvent(makeSkills());
		const before = JSON.stringify(event);
		applyRouting(stateWith({ enabled: false }), event.systemPromptOptions);
		expect(JSON.stringify(event)).toBe(before);
	});

	it("reuses the partition when the same skills arrive in a fresh array", () => {
		const skills = ["alpha", "bravo", "charlie"].map(makeSkill);
		const state = createState({ ...DEFAULT_CONFIG, alwaysList: ["alpha"], listAllBelow: 1 }, "/tmp/config.json");
		const first = applyRouting(state, { skills: [...skills], sections: {} });
		const second = applyRouting(state, { skills: [...skills], sections: {} });

		expect(second).toBe(first);
	});
});
