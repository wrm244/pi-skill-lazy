import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, loadConfig, mergeConfig, resolveConfigPath } from "../src/config.ts";

function configFile(content: string): string {
	const dir = mkdtempSync(join(tmpdir(), "skill-lazy-config-"));
	const path = join(dir, "skill-lazy.json");
	writeFileSync(path, content, "utf8");
	return path;
}

describe("config", () => {
	const savedEnv = process.env["PI_SKILL_LAZY_CONFIG"];

	afterEach(() => {
		if (savedEnv === undefined) delete process.env["PI_SKILL_LAZY_CONFIG"];
		else process.env["PI_SKILL_LAZY_CONFIG"] = savedEnv;
	});

	it("returns the defaults when the file does not exist, without an error", () => {
		const result = loadConfig(join(tmpdir(), "skill-lazy-does-not-exist", "nope.json"));
		expect(result.config).toEqual(DEFAULT_CONFIG);
		expect(result.error).toBeUndefined();
	});

	it("merges a partial config over the defaults", () => {
		const path = configFile(JSON.stringify({ listAllBelow: 30, debug: true }));
		const { config, error } = loadConfig(path);
		expect(error).toBeUndefined();
		expect(config.listAllBelow).toBe(30);
		expect(config.debug).toBe(true);
		expect(config.maxSearchResults).toBe(DEFAULT_CONFIG.maxSearchResults);
		expect(config.alwaysList).toEqual(DEFAULT_CONFIG.alwaysList);
	});

	it("replaces arrays instead of concatenating them", () => {
		const { config } = loadConfig(configFile(JSON.stringify({ alwaysList: ["only-this"] })));
		expect(config.alwaysList).toEqual(["only-this"]);
	});

	it("keeps the default for a field of the wrong type and names it in the error", () => {
		const path = configFile(JSON.stringify({ maxSearchResults: "many" }));
		const { config, error } = loadConfig(path);
		expect(config.maxSearchResults).toBe(DEFAULT_CONFIG.maxSearchResults);
		expect(error).toContain("maxSearchResults");
	});

	it("falls back to defaults when the file is not valid JSON", () => {
		const { config, error } = loadConfig(configFile("{ not json"));
		expect(config).toEqual(DEFAULT_CONFIG);
		expect(error).toBeDefined();
	});

	it("merges aliases key by key", () => {
		const merged = mergeConfig({ aliases: { 图表: ["chart"], 独家: ["custom"] } });
		expect(merged.aliases["图表"]).toEqual(["chart"]);
		expect(merged.aliases["独家"]).toEqual(["custom"]);
	});

	it("ignores unknown fields", () => {
		const { config, error } = loadConfig(configFile(JSON.stringify({ _readme: "hi", nope: 1 })));
		expect(error).toBeUndefined();
		expect(config).toEqual(DEFAULT_CONFIG);
	});

	it("lets PI_SKILL_LAZY_CONFIG override the config path", () => {
		const path = configFile(JSON.stringify({ debug: true }));
		process.env["PI_SKILL_LAZY_CONFIG"] = path;
		expect(resolveConfigPath("/some/agent/dir")).toBe(path);
	});
});

describe("loadConfig hardening", () => {
	it("reads a file that starts with a BOM", () => {
		const path = configFile('\uFEFF{"maxSearchResults": 3}');
		const { config, error } = loadConfig(path);
		expect(error).toBeUndefined();
		expect(config.maxSearchResults).toBe(3);
	});

	it("rejects a zero or fractional maxSearchResults", () => {
		expect(mergeConfig({ maxSearchResults: 0 }, []).maxSearchResults).toBe(DEFAULT_CONFIG.maxSearchResults);
		expect(mergeConfig({ maxSearchResults: 2.5 }, []).maxSearchResults).toBe(DEFAULT_CONFIG.maxSearchResults);
	});

	it("names every rejected field", () => {
		const warnings: string[] = [];
		mergeConfig({ maxSearchResults: 0, listAllBelow: -1, enabled: "yes" }, warnings);
		expect(warnings).toEqual([
			"enabled must be a boolean",
			"listAllBelow must be an integer of at least 0",
			"maxSearchResults must be an integer of at least 1",
		]);
	});
});


describe("resolveConfigPath hardening", () => {
	const savedEnv = process.env["PI_SKILL_LAZY_CONFIG"];

	afterEach(() => {
		if (savedEnv === undefined) delete process.env["PI_SKILL_LAZY_CONFIG"];
		else process.env["PI_SKILL_LAZY_CONFIG"] = savedEnv;
	});

	it("expands a leading ~ in PI_SKILL_LAZY_CONFIG", () => {
		process.env["PI_SKILL_LAZY_CONFIG"] = "~/skill-lazy.json";
		expect(resolveConfigPath("/some/agent/dir")).toBe(join(homedir(), "skill-lazy.json"));
	});

	it("makes a relative PI_SKILL_LAZY_CONFIG absolute", () => {
		process.env["PI_SKILL_LAZY_CONFIG"] = "skill-lazy.json";
		expect(resolveConfigPath("/some/agent/dir")).toBe(join(process.cwd(), "skill-lazy.json"));
	});
});
