import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPromptHint, renderHint } from "../src/hint.ts";
import { DEFAULT_CONFIG, type RouterConfig } from "../src/config.ts";
import { createState } from "../src/state.ts";
import { buildCatalog } from "../src/catalog.ts";
import { renderSkillSection } from "../src/section.ts";

function makeSkill(name: string, description: string): Skill {
	return {
		name,
		description,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

const SKILLS = [
	makeSkill("xlsx", "Create and edit Excel spreadsheets, formulas and charts."),
	makeSkill("docx", "Create and edit Word documents."),
	makeSkill("pptx", "Create and edit PowerPoint slide decks."),
	makeSkill("dart-add-unit-test", "Write unit tests for Dart functions and classes."),
];

/** Only `docx` stays in the prompt, so xlsx, pptx and the dart skill are hidden and hintable. */
function stateWith(over: Partial<RouterConfig> = {}) {
	const state = createState(
		{ ...DEFAULT_CONFIG, alwaysList: ["docx"], alwaysListPatterns: [], listAllBelow: 0, ...over },
		"/tmp/skill-lazy.json",
	);
	state.skills = SKILLS;
	state.catalog = buildCatalog(SKILLS, state.config);
	return state;
}

describe("buildPromptHint", () => {
	it("names the skill and the file to read when the request is a clear match", () => {
		const hint = buildPromptHint(stateWith(), "做个表格，把这几个季度的数据放进去");
		expect(hint?.skillName).toBe("xlsx");
		expect(hint?.text).toContain("/skills/xlsx/SKILL.md");
		expect(hint?.text).toContain("read tool");
	});

	it("stays quiet for a request that matches nothing", () => {
		expect(buildPromptHint(stateWith(), "帮我看看今天天气怎么样")).toBeUndefined();
	});

	it("stays quiet for slash commands and empty prompts", () => {
		expect(buildPromptHint(stateWith(), "/skills stats")).toBeUndefined();
		expect(buildPromptHint(stateWith(), "   ")).toBeUndefined();
	});

	it("stays quiet when the plugin or the hint is switched off", () => {
		expect(buildPromptHint(stateWith({ enabled: false }), "做个表格")).toBeUndefined();
		expect(buildPromptHint(stateWith({ annotatePrompt: false }), "做个表格")).toBeUndefined();
	});

	it("never hints at a skill that is already in the prompt", () => {
		// Everything fits below listAllBelow, so nothing is hidden and there is nothing to hint.
		const state = stateWith({ listAllBelow: 50 });
		expect(state.catalog?.hidden).toEqual([]);
		expect(buildPromptHint(state, "做个表格")).toBeUndefined();
	});
});

describe("renderHint", () => {
	it("collapses whitespace and caps the description", () => {
		const text = renderHint(makeSkill("x", `line one\n\nline two ${"x".repeat(500)}`));
		expect(text).not.toContain("\n");
		expect(text.length).toBeLessThan(460);
	});
});

describe("buildPromptHint regressions", () => {
	it("reaches a hidden skill that only its frontmatter tags match", () => {
		const dir = mkdtempSync(join(tmpdir(), "skill-lazy-hint-"));
		const file = join(dir, "SKILL.md");
		writeFileSync(file, "---\nname: obscure\ntags: [quarterly, ledger]\n---\nBody\n");
		const obscure = makeSkill("obscure", "Nothing in this description resembles the request.");
		obscure.filePath = file;
		obscure.baseDir = dir;
		const state = stateWith();
		state.skills = [...SKILLS, obscure];
		state.catalog = buildCatalog(state.skills, state.config);
		expect(buildPromptHint(state, "reconcile the quarterly ledger")?.skillName).toBe("obscure");
	});

	it("ignores the tail of a very long pasted prompt", () => {
		const state = stateWith();
		const noise = "lorem ipsum dolor sit amet ".repeat(4000);
		expect(buildPromptHint(state, `${noise} 做个表格`)).toBeUndefined();
	});
});

describe("renderSkillSection", () => {
	it("does not carry a per-turn hint, so the prompt stays cacheable", () => {
		const section = renderSkillSection(SKILLS);
		expect(section).not.toContain("Likely for this request");
		expect(section).toContain("skill({action:\"search\"");
	});
});
