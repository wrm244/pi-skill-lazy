import { mkdtempSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Skill } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { parseTagsFromFrontmatter, TagCache } from "../src/tags.ts";

const dir = mkdtempSync(join(tmpdir(), "skill-lazy-tags-"));

function skillAt(name: string, content: string): Skill {
	const filePath = join(dir, `${name}-${Math.random().toString(36).slice(2)}.md`);
	writeFileSync(filePath, content, "utf8");
	return {
		name,
		description: "",
		filePath,
		baseDir: dir,
		sourceInfo: { source: "user" } as Skill["sourceInfo"],
		disableModelInvocation: false,
	};
}

describe("parseTagsFromFrontmatter", () => {
	it("reads an inline array", () => {
		expect(parseTagsFromFrontmatter("---\ntags: [a, b]\n---\nbody")).toEqual(["a", "b"]);
	});

	it("reads a block list", () => {
		expect(parseTagsFromFrontmatter("---\ntags:\n  - planning\n  - docs\n---\nbody")).toEqual(["planning", "docs"]);
	});

	it("reads tags nested under metadata", () => {
		expect(parseTagsFromFrontmatter("---\nmetadata:\n  hermes:\n    tags: [x]\n---\nbody")).toEqual(["x"]);
	});

	it("also accepts keywords", () => {
		expect(parseTagsFromFrontmatter("---\nkeywords: [表格, excel]\n---\n")).toEqual(["表格", "excel"]);
	});

	it("returns an empty list when there is no frontmatter", () => {
		expect(parseTagsFromFrontmatter("# hi\ntags: [a]")).toEqual([]);
	});

	it("lowercases and deduplicates", () => {
		expect(parseTagsFromFrontmatter("---\ntags: [Excel, excel, XLSX]\n---")).toEqual(["excel", "xlsx"]);
	});
});

describe("TagCache", () => {
	it("returns an empty list for a missing file instead of throwing", () => {
		const cache = new TagCache();
		expect(cache.get({ ...skillAt("gone", "---\ntags: [a]\n---"), filePath: join(dir, "definitely-missing.md") })).toEqual([]);
	});

	it("serves the second read from cache", () => {
		const cache = new TagCache();
		const skill = skillAt("cached", "---\ntags: [planning]\n---\nbody");
		const first = cache.get(skill);
		unlinkSync(skill.filePath);
		expect(cache.get(skill)).toEqual(first);
		expect(first).toEqual(["planning"]);
	});

	it("reads the disk again after clear()", () => {
		const cache = new TagCache();
		const skill = skillAt("refresh", "---\ntags: [one]\n---");
		expect(cache.get(skill)).toEqual(["one"]);
		writeFileSync(skill.filePath, "---\ntags: [two]\n---", "utf8");
		cache.clear();
		expect(cache.get(skill)).toEqual(["two"]);
	});


	it("notices a rewrite that keeps the same mtime", () => {
		const cache = new TagCache();
		const skill = skillAt("same-stamp", "---\ntags: [one]\n---\nbody");
		const stamp = new Date(1_700_000_000_000);
		utimesSync(skill.filePath, stamp, stamp);
		expect(cache.get(skill)).toEqual(["one"]);

		// Same mtime, longer file: only the size can tell the two writes apart.
		writeFileSync(skill.filePath, "---\ntags: [two]\n---\nbody and more", "utf8");
		utimesSync(skill.filePath, stamp, stamp);
		expect(cache.get(skill)).toEqual(["two"]);
	});
});

describe("parseTagsFromFrontmatter edge cases", () => {
	it("accepts a list at the key's own indent", () => {
		expect(parseTagsFromFrontmatter("---\ntags:\n- alpha\n- beta\n---\nbody")).toEqual(["alpha", "beta"]);
	});

	it("ignores a trailing comment after an inline list", () => {
		expect(parseTagsFromFrontmatter("---\ntags: [a, b] # note\n---\nbody")).toEqual(["a", "b"]);
	});

	it("still reads tags nested under metadata", () => {
		expect(parseTagsFromFrontmatter("---\nmetadata:\n  keywords: [x]\n---\nbody")).toEqual(["x"]);
	});

	it("returns nothing without frontmatter", () => {
		expect(parseTagsFromFrontmatter("# just a heading\ntags: [a]")).toEqual([]);
	});
});
