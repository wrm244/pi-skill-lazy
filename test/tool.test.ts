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
	const state = createState({ ...DEFAULT_CONFIG, alwaysList: ["xlsx"] }, "/tmp/skill-lazy.json");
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
		const text = executeSkillTool(state, { action: "search", query: "spreadsheet" }).text;
		expect(text.split("\n").length).toBeLessThanOrEqual(state.config.maxSearchResults);
		expect(text).toContain("xlsx");
	});

	it("truncates long descriptions", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "search", query: "long description" }).text;
		const line = text.split("\n").find((candidate) => candidate.includes("long-skill")) ?? "";
		const description = line.split(" — ").at(-1) ?? "";
		expect(description.endsWith("…")).toBe(true);
		expect(description.length).toBeLessThanOrEqual(120);
	});

	it("list shows the hidden skills that the prompt omits", () => {
		const state = makeState();
		expect(state.catalog?.hidden.map((skill) => skill.name)).toContain("docx");
		const text = executeSkillTool(state, { action: "list" }).text;
		expect(text).toContain("- docx");
		expect(text).toContain("- xlsx");
	});

	it("load locates a hidden skill and counts the call", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "load", name: "docx" }).text;
		expect(text).toContain(`location="${docx.filePath}"`);
		expect(state.loaded.get("docx")).toBe(1);
	});

	it("load miss suggests real names", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "load", name: "spreadsheet tools" }).text).toContain("No skill named");
	});

	it("load accepts a fragment of a name instead of costing a second call", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "load", name: "doc" }).text;
		expect(text).toContain(`location="${docx.filePath}"`);
		expect(text).toContain("Matched by part of the name");
	});

	it("search takes a name when the query is missing", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "search", name: "xlsx" }).text;
		expect(text).toContain("xlsx");
	});

	it("tells the model how many skills exist when a search finds nothing", () => {
		const state = makeState();
		const text = executeSkillTool(state, { action: "search", query: "quantum chromodynamics" }).text;
		expect(text).toContain("No skill matched");
		expect(text).toContain(`${state.catalog?.all.length} skills are installed`);
	});

	it("asks for the missing argument", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "search" }).text).toContain("Missing query");
		expect(executeSkillTool(state, { action: "load" }).text).toContain("Missing name");
	});

	it("rejects an unknown action with readable text", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "delete" as never }).text).toContain("Unknown action");
	});
});

describe("executeSkillTool hardening", () => {
	it("reports a malformed call as an error result", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "search" })).toMatchObject({ isError: true });
		expect(executeSkillTool(state, { action: "load" }).isError).toBe(true);
		expect(executeSkillTool(state, { action: "delete" as never }).isError).toBe(true);
	});

	it("reports a query that finds nothing as a normal result", () => {
		const state = makeState();
		const result = executeSkillTool(state, { action: "search", query: "zzzz-nothing-matches" });
		expect(result.isError).toBeUndefined();
		expect(result.text).toContain("No skill matched");
	});

	it("caps hits at the requested limit", () => {
		const state = makeState();
		const all = executeSkillTool(state, { action: "search", query: "helper", limit: 20 }).text.split("\n");
		const one = executeSkillTool(state, { action: "search", query: "helper", limit: 1 })
			.text.split("\n")
			.filter((line) => line.startsWith("- "));
		expect(one).toHaveLength(1);
		expect(all.length).toBeGreaterThan(1);
	});

	it("caps a long list and points back at search", () => {
		const state = makeState();
		state.skills = Array.from({ length: 250 }, (_, index) => ({
			...state.skills[0]!,
			name: `bulk-${String(index).padStart(3, "0")}`,
			filePath: `/skills/bulk-${index}/SKILL.md`,
			baseDir: `/skills/bulk-${index}`,
		}));
		state.catalog = undefined;
		const lines = executeSkillTool(state, { action: "list" }).text.split("\n");
		expect(lines.filter((line) => line.startsWith("- "))).toHaveLength(100);
		expect(lines.join("\n")).toContain("(+150 more skills not listed here.");
	});

	it("loads a name regardless of case", () => {
		const state = makeState();
		expect(executeSkillTool(state, { action: "load", name: "XLSX" }).text).toContain("location=");
		expect(state.loaded.get("xlsx")).toBe(1);
	});

	it("escapes quotes in the pointer element", () => {
		const odd = makeSkill('odd"name', "Odd.", "project");
		const state = makeState([odd, xlsx, docx]);
		const text = executeSkillTool(state, { action: "load", name: 'odd"name' }).text;
		expect(text).toContain("&quot;");
		expect(text).not.toContain('name="odd"name');
	});
});

describe("tool regressions", () => {
	it("flags a spelling fallback in the search output", () => {
		const text = formatSearchHits([{ skill: xlsx, score: 0, fuzzy: true }]);
		expect(text).toContain("similar spelling");
	});

	it("counts a load that matched part of a name", () => {
		const state = makeState();
		executeSkillTool(state, { action: "load", name: "doc" });
		expect(state.loaded.get("docx")).toBe(1);
	});
});
