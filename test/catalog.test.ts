import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { buildCatalog, matchesPattern } from "../src/catalog.ts";
import { DEFAULT_CONFIG, type RouterConfig } from "../src/config.ts";

function makeSkill(name: string, source = "user", extra: Partial<Skill> = {}): Skill {
	return {
		name,
		description: `${name} description`,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source } as Skill["sourceInfo"],
		disableModelInvocation: false,
		...extra,
	};
}

/** Predictable policy for tests: nothing is listed unless a test says so. */
function cfg(over: Partial<RouterConfig> = {}): RouterConfig {
	return { ...DEFAULT_CONFIG, alwaysList: [], listAllBelow: 0, ...over };
}

describe("matchesPattern", () => {
	it("treats * as the only wildcard and escapes everything else", () => {
		expect(matchesPattern("dart-add-unit-test", "dart-*")).toBe(true);
		expect(matchesPattern("pdf", "dart-*")).toBe(false);
		expect(matchesPattern("a.b", "a.b")).toBe(true);
		expect(matchesPattern("axb", "a.b")).toBe(false);
	});
});

describe("buildCatalog", () => {
	it("drops skills with disableModelInvocation from everything", () => {
		const catalog = buildCatalog([makeSkill("visible"), makeSkill("secret", "user", { disableModelInvocation: true })], cfg());
		expect(catalog.all.map((s) => s.name)).toEqual(["visible"]);
		expect(catalog.byName.has("secret")).toBe(false);
		expect(catalog.hidden).toEqual([]);
		expect(catalog.degenerate).toBe(true);
	});

	it("keeps names from alwaysList in the prompt", () => {
		const catalog = buildCatalog([makeSkill("brainstorming"), makeSkill("xlsx")], cfg({ alwaysList: ["brainstorming"] }));
		expect(catalog.listed.map((s) => s.name)).toEqual(["brainstorming"]);
		expect(catalog.hidden.map((s) => s.name)).toEqual(["xlsx"]);
	});

	it("keeps glob matches from alwaysListPatterns in the prompt", () => {
		const catalog = buildCatalog(
			[makeSkill("dart-add-unit-test"), makeSkill("dart-use-ffigen"), makeSkill("pdf")],
			cfg({ alwaysListPatterns: ["dart-*"] }),
		);
		expect(catalog.listed.map((s) => s.name)).toEqual(["dart-add-unit-test", "dart-use-ffigen"]);
		expect(catalog.hidden.map((s) => s.name)).toEqual(["pdf"]);
	});

	it("lets alwaysHide win over alwaysList", () => {
		const catalog = buildCatalog([makeSkill("brainstorming"), makeSkill("xlsx")], cfg({ alwaysList: ["brainstorming"], alwaysHide: ["brainstorming"] }));
		expect(catalog.all.map((s) => s.name)).toEqual(["xlsx"]);
		expect(catalog.listed.map((s) => s.name)).toEqual(["xlsx"]);
		expect(catalog.promoted?.map((s) => s.name)).toEqual(["xlsx"]);
		expect(catalog.hidden).toEqual([]);
	});

	it("promotes the shortest skills when alwaysList matches nothing", () => {
		const long = makeSkill("verbose", "user");
		long.description = "a much longer description that costs more tokens";
		const catalog = buildCatalog([makeSkill("tiny"), long], cfg());
		expect(catalog.listed.map((s) => s.name)).toEqual(["tiny", "verbose"]);
		expect(catalog.promoted?.map((s) => s.name)).toEqual(["tiny", "verbose"]);
		expect(catalog.hidden).toEqual([]);
	});

	it("promotes at most three skills, so a large catalog still keeps a floor", () => {
		const skills = Array.from({ length: 20 }, (_, index) => makeSkill(`filler-${index}`));
		const catalog = buildCatalog(skills, cfg({ alwaysList: [], alwaysListPatterns: [] }));
		expect(catalog.listed).toHaveLength(3);
		expect(catalog.hidden).toHaveLength(17);
		expect(catalog.promoted?.map((s) => s.name)).toEqual(catalog.listed.map((s) => s.name));
	});

	it("lists everything when the plugin is disabled", () => {
		const catalog = buildCatalog([makeSkill("a"), makeSkill("b")], cfg({ enabled: false }));
		expect(catalog.listed.map((s) => s.name)).toEqual(["a", "b"]);
		expect(catalog.hidden).toEqual([]);
		expect(catalog.degenerate).toBe(true);
	});

	it("lists everything when the candidate count is at or below listAllBelow", () => {
		const catalog = buildCatalog([makeSkill("a"), makeSkill("b")], cfg({ listAllBelow: 2 }));
		expect(catalog.listed.map((s) => s.name)).toEqual(["a", "b"]);
		expect(catalog.degenerate).toBe(true);
	});

	it("is degenerate when nothing ends up hidden", () => {
		const catalog = buildCatalog([makeSkill("a")], cfg({ alwaysList: ["a"] }));
		expect(catalog.hidden).toEqual([]);
		expect(catalog.degenerate).toBe(true);
	});

	it("keeps same-named skills from different sources, byName taking the first", () => {
		const catalog = buildCatalog([makeSkill("dup", "user", { filePath: "/u/dup/SKILL.md" }), makeSkill("dup", "project", { filePath: "/p/dup/SKILL.md" })], cfg());
		expect(catalog.all).toHaveLength(2);
		expect(catalog.byName.get("dup")?.filePath).toBe("/u/dup/SKILL.md");
		expect(catalog.groups.map((g) => `${g.source}:${g.skills.length}`)).toEqual(["project:1", "user:1"]);
	});
});