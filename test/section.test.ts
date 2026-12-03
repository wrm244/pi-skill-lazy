import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { renderSkillSection, renderStartupNotice, SECTION_NAME } from "../src/section.ts";

function makeSkill(name: string): Skill {
	return {
		name,
		description: "x".repeat(500),
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

describe("renderSkillSection", () => {
	it("names the hidden skills in alphabetical order with the count", () => {
		const text = renderSkillSection([makeSkill("pdf"), makeSkill("docx"), makeSkill("xlsx")]);
		expect(text.startsWith("3 skills are installed but not listed here: docx, pdf, xlsx.")).toBe(true);
		expect(text).toContain('skill({action:"search", query:"…"})');
		expect(text).toContain('skill({action:"load", name})');
		expect(text).toContain("use the skill tool first");
	});

	it("summarises the tail once the sample fills up", () => {
		const names = Array.from({ length: 20 }, (_, index) => makeSkill(`skill-${String(index).padStart(2, "0")}`));
		const text = renderSkillSection(names);
		expect(text).toContain("(+8 more)");
		expect(text).not.toContain("skill-19");
	});

	it("escapes angle brackets and ampersands in names", () => {
		const text = renderSkillSection([makeSkill("a<b"), makeSkill("c&d")]);
		expect(text).toContain("a&lt;b");
		expect(text).toContain("c&amp;d");
		expect(text).not.toContain("<b");
	});

	it("stays small even with a long skill list", () => {
		const many = Array.from({ length: 200 }, (_, index) => makeSkill(`skill-${index}`));
		expect(renderSkillSection(many).length).toBeLessThan(700);
	});

	it("keeps the fixed wording under 380 characters", () => {
		// 12 names of 30 characters are the worst case, so the prose itself has to stay short.
		const longNames = Array.from({ length: 12 }, (_, index) => makeSkill(`skill-with-a-long-name-${index}`));
		const text = renderSkillSection(longNames);
		const prose = text.slice(text.indexOf(". ") + 2);

		expect(prose.length).toBeLessThan(380);
	});

	it("exports the section name the prompt tag uses", () => {
		expect(SECTION_NAME).toBe("skill_lazy");
	});

	it("names the plugin and the counts in the startup banner", () => {
		const notice = renderStartupNotice(5, 52);

		expect(notice).toContain("[skill-lazy]");
		expect(notice).toContain("5 skills stay");
		expect(notice).toContain("the other 52 of 57");
		expect(notice).toContain("/skills search");
	});

	it("says nothing is routed when every skill is listed", () => {
		const notice = renderStartupNotice(3, 0);

		expect(notice).toContain("all 3 skills are listed");
		expect(notice).not.toContain("are behind the skill tool");
	});
});
