import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { BUILTIN_ALIASES } from "../src/aliases.ts";
import { createSearchIndex, editDistance, scoreSkill, searchSkills } from "../src/search.ts";
import { currentCatalog, createState, invalidateCatalog } from "../src/state.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";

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

describe("search index", () => {
	const queries = [
		"xlsx",
		"表格",
		"skill xlsx",
		"xlsxx",
		"做个表，把数据填进去",
		"code review",
		"tdd",
		"read this",
	];

	it("matches the unindexed ranking for representative queries", () => {
		const index = createSearchIndex(fixtures);
		for (const query of queries) {
			const indexed = searchSkills(fixtures, query, { ...opts, index }).map((hit) => [hit.skill.name, hit.score]);
			const plain = searchSkills(fixtures, query, opts).map((hit) => [hit.skill.name, hit.score]);
			expect(indexed).toEqual(plain);
		}
	});

	it("finds a tag-only hit through the index", () => {
		const index = createSearchIndex(fixtures);
		const tagsOf = (skill: Skill): string[] => (skill.name === "xlsx" ? ["table", "excel"] : []);
		expect(searchSkills(fixtures, "table", { ...opts, index, tagsOf })[0]?.skill.name).toBe("xlsx");
	});
});

describe("ranking signals", () => {
	it("weighs a word the query only reached through the alias table below the query's own word", () => {
		const gitSkill = makeSkill("git-worktree", "Isolate work in another checkout");
		const commitSkill = makeSkill("commit-helper", "Commit in the house style");
		const query = { tokens: ["git", "commit"], phrases: [], text: "git 提交", literal: new Set(["git"]) };
		const idf = new Map([
			["git", 1],
			["commit", 1],
		]);
		expect(scoreSkill(gitSkill, query, idf)).toBeGreaterThan(scoreSkill(commitSkill, query, idf));
	});

	it("finds a skill by its acronym", () => {
		const skills = [makeSkill("test-driven-development", "Write the test first"), makeSkill("dart-add-unit-test", "Unit tests")];
		expect(searchSkills(skills, "tdd", opts)[0]?.skill.name).toBe("test-driven-development");
	});

	it("puts a skill whose name is most of the query above one that shares a single word", () => {
		const skills = [
			makeSkill("security-audit", "Find vulnerabilities"),
			makeSkill("requesting-code-review", "Ask someone to review a change"),
		];
		expect(searchSkills(skills, "code review", opts)[0]?.skill.name).toBe("requesting-code-review");
	});

	it("sends a pdf request to the pdf skill, not the docx one that warns about pdfs", () => {
		const skills = [
			makeSkill("docx", "Create and edit Word documents. Do NOT use for PDFs: use the pdf skill."),
			makeSkill("pdf", "Read, fill and merge PDF files."),
			...fillers,
		];
		expect(searchSkills(skills, "convert this to a pdf", opts)[0]?.skill.name).toBe("pdf");
		expect(searchSkills(skills, "make a pdf", opts)[0]?.skill.name).toBe("pdf");
	});

	it("answers a short spoken Chinese request through the alias table", () => {
		const hits = searchSkills(fixtures, "做个表，把数据填进去", opts);
		expect(hits[0]?.skill.name).toBe("xlsx");
	});

	it("does not let one shared Chinese character outrank a real match", () => {
		const skills = [
			makeSkill("xlsx", "Create and edit spreadsheets"),
			makeSkill("noise", "当你不知道选哪个技能时使用，给它几个词就好"),
			...fillers,
		];
		const hits = searchSkills(skills, "弄个表格", opts);
		expect(hits[0]?.skill.name).toBe("xlsx");
	});

	it("returns nothing rather than a confident wrong answer", () => {
		// Every word here is filler, so any hit would be noise dressed up as a lead.
		expect(searchSkills(fixtures, "help me with this", opts)).toEqual([]);
		expect(searchSkills(fixtures, "make a powerpoint", opts)).toEqual([]);
	});

	it("matches an accented or non-Latin word in a name", () => {
		const skills = [makeSkill("Übersicht", "Overview of a project"), ...fillers];
		expect(searchSkills(skills, "ubersicht", opts)[0]?.skill.name).toBe("Übersicht");
	});

	it("prefers the shorter name when two skills score the same", () => {
		const skills = [makeSkill("very-long-docx-helper", "Word files"), makeSkill("docx", "Word files")];
		expect(searchSkills(skills, "docx", opts)[0]?.skill.name).toBe("docx");
	});
});

describe("editDistance", () => {
	it("counts single-character edits", () => {
		expect(editDistance("xlsx", "xlsxx")).toBe(1);
		expect(editDistance("abc", "abc")).toBe(0);
		expect(editDistance("", "abc")).toBe(3);
	});
});

describe("recall regressions", () => {
	const auth = [0, 1, 2].map((index) => makeSkill(`auth-${index}`, "Handle authentication and login flows"));
	const crowd = Array.from({ length: 33 }, (_, index) => makeSkill(`chore-${index}`, "A generic helper for everyday chores"));
	const many = [...auth, ...crowd];

	it("finds a skill from one rare word in its description, whatever else the query says", () => {
		for (const query of ["authentication", "fix authentication", "authentication issue", "how do I do authentication"]) {
			expect(searchSkills(many, query, opts).map((hit) => hit.skill.name)).toContain("auth-0");
		}
	});

	it("keeps a four-character fragment of a description word", () => {
		const skills = [makeSkill("signin", "Handle authentication flows"), ...fillers];
		expect(searchSkills(skills, "auth", opts).map((hit) => hit.skill.name)).toContain("signin");
	});

	it("does not fuzzy-match a short unrelated word", () => {
		expect(searchSkills(fixtures, "png", opts)).toEqual([]);
	});

	it("marks a spelling fallback so the caller knows it is not a real match", () => {
		const hits = searchSkills(fixtures, "xlsz", opts);
		expect(hits[0]?.skill.name).toBe("xlsx");
		expect(hits[0]?.fuzzy).toBe(true);
	});

	it("clamps a nonsensical max to one hit", () => {
		expect(searchSkills(fixtures, "skill", { ...opts, max: 0 })).toHaveLength(1);
		expect(searchSkills(fixtures, "skill", { ...opts, max: -3 })).toHaveLength(1);
		expect(searchSkills(fixtures, "skill", { ...opts, max: Number.NaN })).toHaveLength(1);
	});
});


describe("duplicate names", () => {
	const user = { ...makeSkill("xlsx", "Create and edit spreadsheets"), filePath: "/user/xlsx/SKILL.md" };
	const project = { ...makeSkill("xlsx", "Create and edit spreadsheets"), filePath: "/project/xlsx/SKILL.md" };

	it("returns one hit per skill name", () => {
		const hits = searchSkills([user, project], "spreadsheet", opts);
		expect(hits).toHaveLength(1);
		expect(hits[0]?.skill.name).toBe("xlsx");
	});

	it("picks the same one whichever order the skills arrive in", () => {
		const forward = searchSkills([user, project], "spreadsheet", opts).map((hit) => hit.skill.filePath);
		const backward = searchSkills([project, user], "spreadsheet", opts).map((hit) => hit.skill.filePath);
		expect(forward).toEqual(backward);
	});
});

describe("catalog-owned search index", () => {
	it("rebuilds after a catalog invalidation so an edited description is searchable", () => {
		const state = createState({ ...DEFAULT_CONFIG, alwaysList: [], listAllBelow: 0 }, "/tmp/skill-lazy-index.json");
		const original = makeSkill("writer", "Write prose");
		state.skills = [original, ...fillers];
		const catalog = currentCatalog(state);
		expect(catalog).toBeDefined();
		expect(state.searchIndex).toBeDefined();
		expect(searchSkills(catalog!.all, "prose", { ...opts, index: state.searchIndex })[0]?.skill.name).toBe("writer");

		const edited = { ...original, description: "Compose symphonies" };
		state.skills = [edited, ...fillers];
		invalidateCatalog(state);
		const rebuilt = currentCatalog(state)!;
		expect(searchSkills(rebuilt.all, "symphonies", { ...opts, index: state.searchIndex })[0]?.skill.name).toBe("writer");
		expect(searchSkills(rebuilt.all, "prose", { ...opts, index: state.searchIndex })).toEqual([]);
	});
});