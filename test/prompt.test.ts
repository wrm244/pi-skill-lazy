import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type RouterConfig } from "../src/config.ts";
import {
	parsePromptSkillNames,
	routingCountsFromPrompt,
	TOOL_DESCRIPTION,
	TOOL_PROMPT_GUIDELINES,
	TOOL_PROMPT_SNIPPET,
} from "../src/prompt.ts";
import { renderSkillSection } from "../src/section.ts";

/** The host's own escaping, mirrored so these fixtures are what a real prompt contains. */
function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/** A prompt shaped like `formatSkillsForPrompt` writes it, for the given skill names. */
function promptWith(names: string[]): string {
	const skills = names
		.map(
			(name) =>
				`  <skill>\n    <name>${escapeXml(name)}</name>\n` +
				`    <description>${escapeXml(`${name} does something useful`)}</description>\n` +
				`    <location>${escapeXml(`/skills/${name}/SKILL.md`)}</location>\n  </skill>`,
		)
		.join("\n");
	return [
		"The following skills provide specialized instructions for specific tasks.",
		"",
		"<available_skills>",
		skills,
		"</available_skills>",
	].join("\n");
}

function skill(name: string): Skill {
	return {
		name,
		description: `${name} does something useful`,
		filePath: `/skills/${name}/SKILL.md`,
		baseDir: `/skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

const CONFIG: RouterConfig = {
	...DEFAULT_CONFIG,
	alwaysList: ["brainstorming"],
	alwaysListPatterns: [],
	alwaysHide: [],
	listAllBelow: 0,
};

describe("parsePromptSkillNames", () => {
	it("reads the names back out of the host's own skill block", () => {
		expect(parsePromptSkillNames(promptWith(["pdf", "xlsx", "docx"]))).toEqual(["pdf", "xlsx", "docx"]);
	});

	it("undoes the escaping the host applies", () => {
		expect(parsePromptSkillNames(promptWith(["a&b", "c<d", "e'f"]))).toEqual(["a&b", "c<d", "e'f"]);
	});

	it("returns nothing when the prompt lists no skills", () => {
		expect(parsePromptSkillNames("You are a coding agent.")).toEqual([]);
	});

	it("ignores name tags that belong to some other section", () => {
		const prompt = `## Workflow\n<name>not-a-skill</name>\n\n${promptWith(["pdf"])}`;
		expect(parsePromptSkillNames(prompt)).toEqual(["pdf"]);
	});

	it("does not read names out of a description", () => {
		const prompt = promptWith(["pdf"]).replace("<description>pdf", "<description><name>smuggled</name> pdf");
		expect(parsePromptSkillNames(prompt)).toEqual(["pdf"]);
	});
});

describe("routingCountsFromPrompt", () => {
	it("splits the names the way the router will split the real list", () => {
		expect(routingCountsFromPrompt(promptWith(["brainstorming", "pdf", "xlsx", "docx"]), CONFIG)).toEqual({
			listed: 1,
			hidden: 3,
		});
	});

	it("drops the skills `alwaysHide` removes from both sides", () => {
		const config: RouterConfig = { ...CONFIG, alwaysHide: ["docx"] };
		expect(routingCountsFromPrompt(promptWith(["brainstorming", "pdf", "xlsx", "docx"]), config)).toEqual({
			listed: 1,
			hidden: 2,
		});
	});

	it("honours `listAllBelow`", () => {
		const config: RouterConfig = { ...CONFIG, listAllBelow: 12 };
		expect(routingCountsFromPrompt(promptWith(["brainstorming", "pdf", "xlsx"]), config)).toEqual({
			listed: 3,
			hidden: 0,
		});
	});

	it("returns undefined when there is nothing to count", () => {
		expect(routingCountsFromPrompt("no skills here", CONFIG)).toBeUndefined();
	});
});

describe("per-turn prompt cost", () => {
	/** What the plugin adds to every system prompt for a 36-hidden-skill install. */
	function overhead(): number {
		const hidden = Array.from({ length: 36 }, (_, index) => skill(`hidden-skill-${String(index).padStart(2, "0")}`));
		return (
			renderSkillSection(hidden).length +
			TOOL_PROMPT_SNIPPET.length +
			TOOL_PROMPT_GUIDELINES.join("\n").length
		);
	}

	it("stays under budget", () => {
		expect(overhead()).toBeLessThan(1300);
	});

	it("does not pay for the same instruction twice", () => {
		expect(TOOL_PROMPT_GUIDELINES.length).toBeLessThanOrEqual(2);
	});

	it("still tells the model how to reach a hidden skill", () => {
		const section = renderSkillSection([skill("pdf")]);
		expect(section).toContain('skill({action:"search"');
		expect(section).toContain('skill({action:"list"})');
		expect(section).toContain('skill({action:"load", name})');
		expect(section).toContain("Before improvising");
	});

	it("describes the tool as covering the listed skills too", () => {
		expect(TOOL_DESCRIPTION).toContain("listed or not");
	});
});
