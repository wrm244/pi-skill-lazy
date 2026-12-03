import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { BUILTIN_ALIASES } from "../src/aliases.ts";
import { editDistance, searchSkills } from "../src/search.ts";

function makeSkill(name: string, description = ""): Skill {
	return {
		name,
		description,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

const fillers = Array.from({ length: 10 }, (_, index) => makeSkill(`filler-${index}`, "A generic skill for skill routing and skill loading"));

const fixtures: Skill[] = [
	makeSkill("xlsx", "Create and edit spreadsheets, formulas and charts"),
	makeSkill("pdf", "Extract text from documents and merge pages"),
	makeSkill("sheet-desc", "Reads xlsx workbooks"),
	makeSkill("dart-add-unit-test", "Write unit tests with package:test"),
	...fillers,
];

const opts = { max: 5, aliases: BUILTIN_ALIASES };

describe("searchSkills", () => {
	it("ranks a name hit above a description hit", () => {
		const hits = searchSkills(fixtures, "xlsx", opts);
		expect(hits[0]?.skill.name).toBe("xlsx");
		expect(hits.map((hit) => hit.skill.name)).toContain("sheet-desc");
	});

	it("is deterministic for equal scores regardless of input order", () => {
		const forward = searchSkills(fixtures, "skill", opts).map((hit) => hit.skill.name);
		const backward = searchSkills([...fixtures].reverse(), "skill", opts).map((hit) => hit.skill.name);
		expect(forward).toEqual(backward);
	});

	it("routes a Chinese phrase to an English skill through aliases", () => {
		expect(searchSkills(fixtures, "表格", opts).map((hit) => hit.skill.name)).toContain("xlsx");
	});

	it("suppresses tokens that appear everywhere", () => {
		const hits = searchSkills(fixtures, "skill xlsx", opts);
		expect(hits[0]?.skill.name).toBe("xlsx");
	});

	it("returns nothing for a blank query", () => {
		expect(searchSkills(fixtures, "   ", opts)).toEqual([]);
	});

	it("falls back to edit distance when nothing scores", () => {
		expect(searchSkills(fixtures, "xlsxx", opts)[0]?.skill.name).toBe("xlsx");
	});

	it("respects max", () => {
		expect(searchSkills(fixtures, "skill", { ...opts, max: 2 })).toHaveLength(2);
	});

	it("uses tags from tagsOf without letting a throwing lookup break the search", () => {
		const hits = searchSkills(fixtures, "table", { ...opts, tagsOf: (skill) => (skill.name === "xlsx" ? ["table", "excel"] : []) });
		expect(hits[0]?.skill.name).toBe("xlsx");
		const broken = searchSkills(fixtures, "table", {
			...opts,
			tagsOf: () => {
				throw new Error("boom");
			},
		});
		expect(Array.isArray(broken)).toBe(true);
	});
});

describe("editDistance", () => {
	it("counts single-character edits", () => {
		expect(editDistance("xlsx", "xlsxx")).toBe(1);
		expect(editDistance("abc", "abc")).toBe(0);
		expect(editDistance("", "abc")).toBe(3);
	});
});