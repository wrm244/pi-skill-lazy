import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { buildCatalog } from "../src/catalog.ts";
import { createState } from "../src/state.ts";
import { executeSkillTool, formatList, formatLoadResult, formatSearchHits } from "../src/tool.ts";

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

const xlsx = makeSkill("xlsx", "Create, edit and format spreadsheets with formulas and charts.");
const docx = makeSkill("docx", "Create and edit Word documents, including tracked changes.");
const long = makeSkill("long-skill", `${"very long description ".repeat(20)}`.slice(0, 400));

/** Enough fillers that the catalog is routed instead of listing everything. */
function makeState(skills: Skill[] = [xlsx, docx, long]) {
	const fillers = Array.from({ length: 12 }, (_, index) => makeSkill(`filler-${index}`, "Unrelated helper.", "project"));
	const all = [...skills, ...fillers];
	const state = createState({ ...DEFAULT_CONFIG, alwaysList: [] }, "/tmp/skill-router.json");
	state.skills = all;
	state.catalog = buildCatalog(all, state.config);
	return state;
}

describe("formatSearchHits", () => {
	it("lists name, path and description per hit", () => {
		const text = formatSearchHits([{ skill: xlsx, score: 9 }]);
		expect(text).toContain("xlsx");
		expect(text).toContain(xlsx.filePath);
		expect(text).toContain("spreadsheets");
	});

	it("says how to widen an empty result", () => {
		expect(formatSearchHits([])).toContain("No skill matched");
	});
});

describe("formatList", () => {
	it("groups by source and includes every name", () => {
		const catalog = buildCatalog([xlsx, docx, makeSkill("dart-test", "Dart tests.", "project")], { ...DEFAULT_CONFIG, alwaysList: [] });
		const text = formatList(catalog);
		expect(text).toContain("user (2)");
		expect(text).toContain("project (1)");
		expect(text).toContain("- xlsx");
		expect(text).toContain("- docx");
		expect(text).toContain("- dart-test");
	});
});

describe("formatLoadResult", () => {
	it("returns a pointer, never the skill body", () => {
		const text = formatLoadResult(xlsx, []);
		expect(text).toContain(`location="${xlsx.filePath}"`);
		expect(text).toContain(`baseDir="${xlsx.baseDir}"`);
		expect(text).not.toContain("spreadsheets");
		expect(text.length).toBeLessThan(400);
	});

	it("suggests the closest names instead of throwing", () => {
		const text = formatLoadResult(undefined, [{ skill: xlsx, score: 3 }]);
		expect(text).toContain("No skill named");
		expect(text).toContain("xlsx");
	});
});

describe("executeSkillTool", () => {
	it("search returns no more hits than maxSearchResults", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "search", query: "spreadsheet" });
		expect(text.split("\n").length).toBeLessThanOrEqual(state.config.maxSearchResults);
		expect(text).toContain("xlsx");
	});

	it("truncates long descriptions", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "search", query: "long description" });
		const line = text.split("\n").find((candidate) => candidate.includes("long-skill")) ?? "";
		const description = line.split(" — ").at(-1) ?? "";
		expect(description.endsWith("…")).toBe(true);
		expect(description.length).toBeLessThanOrEqual(120);
	});

	it("list shows the hidden skills that the prompt omits", () => {
		const state = makeState();
		expect(state.catalog?.listed ?? []).toHaveLength(0);
		expect(executeSkillTool(state, { action: "list" })).toContain("- xlsx");
	});

	it("load locates a hidden skill and counts the call", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "load", name: "docx" });
		expect(text).toContain(`location="${docx.filePath}"`);
		expect(state.loaded.get("docx")).toBe(1);
	});

	it("load miss suggests real names", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "load", name: "xls" })).toContain("No skill named");
	});

	it("asks for the missing argument", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "search" })).toContain("Missing query");
		expect(executeSkillTool(state, { action: "load" })).toContain("Missing name");
	});

	it("rejects an unknown action with readable text", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "delete" as never })).toContain("Unknown action");
	});
});