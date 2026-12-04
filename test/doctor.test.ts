import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { readPluginVersion, renderDoctor, versionLine } from "../src/doctor.ts";
import { createState, seedSkills } from "../src/state.ts";
import type { Skill } from "@earendil-works/pi-coding-agent";

function makeSkill(name: string): Skill {
	return {
		name,
		description: `${name} does something useful`,
		filePath: `/tmp/doctor-skills/${name}/SKILL.md`,
		baseDir: `/tmp/doctor-skills/${name}`,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

const SKILLS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"].map(makeSkill);

function stateWith(overrides: Partial<typeof DEFAULT_CONFIG> = {}) {
	return createState(
		{ ...DEFAULT_CONFIG, alwaysList: ["alpha"], listAllBelow: 1, ...overrides },
		"/tmp/definitely-missing-skill-lazy.json",
	);
}

describe("renderDoctor", () => {
	it("reports the version, the config file and the split", () => {
		const state = stateWith();
		state.skills = SKILLS;
		const text = renderDoctor(state);

		expect(text).toContain("/skills doctor");
		expect(text).toContain(`plugin: ${readPluginVersion()}`);
		expect(text).toContain("missing, built-in defaults in use");
		expect(text).toContain("skills: 8 installed");
		expect(text).toContain("listed in prompt: 1");
		expect(text).toContain("hidden behind the skill tool: 7");
		expect(text).toContain("routing: active");
		expect(text).toMatch(/prompt section: \d+ chars \(about \d+ tokens\)/);
	});

	it("says routing is inactive when the config disables it", () => {
		const state = stateWith({ enabled: false });
		state.skills = SKILLS;

		expect(renderDoctor(state)).toContain("routing: inactive (disabled in config)");
	});


	it("says routing is inactive when the host does not expose the skill tool", () => {
		const state = stateWith();
		state.skills = SKILLS;
		state.toolActive = false;

		expect(renderDoctor(state)).toContain("routing: inactive (the skill tool is not active");
	});
	it("says routing is inactive when everything fits below listAllBelow", () => {
		const state = stateWith({ listAllBelow: 50 });
		state.skills = SKILLS;

		expect(renderDoctor(state)).toContain("routing: inactive (nothing to hide: 8 skills, listAllBelow 50)");
	});

	it("mentions the skill it kept when alwaysList matches nothing", () => {
		const state = stateWith({ alwaysList: ["not-installed-anywhere"] });
		state.skills = SKILLS;

		expect(renderDoctor(state)).toContain("promoted: none of alwaysList is installed");
	});

	it("reports a config file that failed to parse", () => {
		const state = stateWith();
		state.skills = SKILLS;
		state.configError = "Unexpected token";

		expect(renderDoctor(state)).toContain("rejected: Unexpected token");
	});
});

describe("versionLine", () => {
	it("confirms an up to date install", () => {
		expect(versionLine("0.2.1", "0.2.1")).toBe("published: 0.2.1 (up to date)");
	});

	it("points at the update command when the published version is newer", () => {
		const line = versionLine("0.1.0", "0.2.1");

		expect(line).toContain("published: 0.2.1");
		expect(line).toContain('run "pi update npm:pi-skill-lazy"');
	});

	it("stays quiet when npm cannot be reached", () => {
		expect(versionLine("0.2.1", undefined)).toContain("could not be read");
	});
});

describe("seedSkills", () => {
	it("fills an empty state so commands work before the first prompt", () => {
		const state = stateWith();
		seedSkills(state, SKILLS);

		expect(state.skills).toHaveLength(8);
		expect(renderDoctor(state)).toContain("skills: 8 installed");
	});

	it("never overwrites a state that already knows its skills", () => {
		const state = stateWith();
		seedSkills(state, SKILLS);
		seedSkills(state, [makeSkill("only-one")]);

		expect(state.skills).toHaveLength(8);
	});
});
