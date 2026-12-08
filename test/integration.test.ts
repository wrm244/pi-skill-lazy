import * as fs from "node:fs";
import { formatSkillsForPrompt } from "@earendil-works/pi-coding-agent";
import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { applyRouting } from "../src/apply.ts";
import { DEFAULT_CONFIG, type RouterConfig } from "../src/config.ts";
import { createState, currentCatalog, invalidateCatalog } from "../src/state.ts";
import { buildPromptHint } from "../src/hint.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
		expect(sections["skill_lazy"]).toContain("25 skills are installed but not in this prompt");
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

	it("promotes a few skills when alwaysList matches nothing installed", () => {
		const skills = Array.from({ length: 20 }, (_, index) => makeSkill(`filler-${index}`));
		const event = makeEvent(skills);
		const catalog = applyRouting(stateWith({ alwaysList: [], alwaysListPatterns: [] }), event.systemPromptOptions);
		expect(catalog?.listed).toHaveLength(3);
		expect(catalog?.promoted).toHaveLength(3);
		const sections = event.systemPromptOptions.sections as Record<string, string>;
		expect(sections["skill_lazy"]).toContain("17 skills are installed but not in this prompt");
	});

	it("keeps the hidden set intact after a config reload", () => {
		const state = stateWith();
		const options = makeEvent(makeSkills()).systemPromptOptions as { skills?: Skill[]; sections?: Record<string, string> };
		applyRouting(state, options);
		const before = state.catalog!.hidden.length;

		// `/skills reload` clears the catalog but keeps the pristine list; the host then hands
		// back the filtered array this plugin wrote, which must not become the new source.
		invalidateCatalog(state);
		applyRouting(state, options);

		expect(state.catalog!.hidden.length).toBe(before);
		expect(state.skills).toHaveLength(30);
	});

	it("adds the skill tool back when the host selected a smaller tool set", () => {
		const options = makeEvent(makeSkills()).systemPromptOptions as {
			skills?: Skill[];
			sections?: Record<string, string>;
			selectedTools?: string[];
		};
		options.selectedTools = ["read", "bash"];
		applyRouting(stateWith(), options);
		expect(options.selectedTools).toContain("skill");
	});

	it("leaves a tool selection that already has the skill tool alone", () => {
		const options = makeEvent(makeSkills()).systemPromptOptions as {
			skills?: Skill[];
			sections?: Record<string, string>;
			selectedTools?: string[];
		};
		options.selectedTools = ["read", "skill"];
		applyRouting(stateWith(), options);
		expect(options.selectedTools).toEqual(["read", "skill"]);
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

describe("applyRouting regressions", () => {
	it("recognises its own filtered list by content when the host copied it", () => {
		const state = stateWith();
		const options = makeEvent(makeSkills()).systemPromptOptions as { skills?: Skill[]; sections?: Record<string, string> };
		applyRouting(state, options);

		// The host rebuilds its list every turn, so what comes back is a copy and never the array
		// this plugin wrote. Content is the only thing that can tell the two apart.
		const filtered = [...(options.skills as Skill[])];
		invalidateCatalog(state);
		applyRouting(state, { skills: filtered, sections: {} });

		expect(state.skills).toHaveLength(30);
		expect(state.catalog?.hidden).toHaveLength(25);
	});

	it("rebuilds when a skill stops being invocable", () => {
		const skills = makeSkills();
		const state = stateWith();
		const first = applyRouting(state, { skills: [...skills], sections: {} });
		const changed = skills.map((skill) =>
			skill.name === ALWAYS[0] ? { ...skill, disableModelInvocation: true } : skill,
		);
		const second = applyRouting(state, { skills: changed, sections: {} });

		expect(second).not.toBe(first);
		expect(second?.listed.map((skill) => skill.name)).not.toContain(ALWAYS[0]);
	});

	it("leaves the prompt alone when the skill tool is not active", () => {
		const event = makeEvent(makeSkills());
		const before = JSON.stringify(event);

		expect(applyRouting(stateWith(), event.systemPromptOptions, false)).toBeUndefined();
		expect(JSON.stringify(event)).toBe(before);
	});

	it("keeps the catalog it builds on demand", () => {
		const state = stateWith();
		state.skills = makeSkills();

		const built = currentCatalog(state);
		expect(state.catalog).toBe(built);
		expect(currentCatalog(state)).toBe(built);
	});

	it("reads frontmatter tags only once across turns", () => {
		const dir = fs.mkdtempSync(join(tmpdir(), "skill-lazy-hint-"));
		const file = join(dir, "SKILL.md");
		fs.writeFileSync(file, "---\ntags: [ledger]\n---\nbody", "utf8");
		const tagged = { ...makeSkill("hidden-ledger"), filePath: file, baseDir: dir };
		const skills = [...ALWAYS.map(makeSkill), tagged, ...makeSkills(30).slice(ALWAYS.length + 1)];
		const state = stateWith();
		applyRouting(state, { skills, sections: {} });

		vi.mocked(fs.statSync).mockClear();
		vi.mocked(fs.openSync).mockClear();
		buildPromptHint(state, "ledger");
		const opens = vi.mocked(fs.openSync).mock.calls.length;
		expect(opens).toBeGreaterThan(0);
		expect(vi.mocked(fs.statSync)).not.toHaveBeenCalled();

		buildPromptHint(state, "ledger");
		expect(vi.mocked(fs.statSync)).not.toHaveBeenCalled();
		expect(vi.mocked(fs.openSync)).toHaveBeenCalledTimes(opens);
	});
});
});
