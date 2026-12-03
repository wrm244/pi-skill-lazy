import { describe, expect, it } from "vitest";
import { BUILTIN_ALIASES, effectiveAliases, expandQuery } from "../src/aliases.ts";

describe("expandQuery", () => {
	it("adds the English words for a Chinese key", () => {
		const expanded = expandQuery("把表格转成图片", BUILTIN_ALIASES);
		expect(expanded.tokens).toContain("spreadsheet");
		expect(expanded.tokens).toContain("xlsx");
		expect(expanded.phrases.some((phrase) => phrase.includes("表格"))).toBe(true);
	});

	it("matches Latin keys on word boundaries only", () => {
		const expanded = expandQuery("latest news", BUILTIN_ALIASES);
		expect(expanded.tokens).not.toContain("unit");
		expect(expanded.tokens).not.toContain("spec");
	});

	it("does not fire a short key inside a longer word", () => {
		expect(expandQuery("guide", BUILTIN_ALIASES).tokens).not.toContain("frontend");
		expect(expandQuery("digital", BUILTIN_ALIASES).tokens).not.toContain("commit");
	});

	it("still fires on a whole word, case-insensitively", () => {
		expect(expandQuery("Test the parser", BUILTIN_ALIASES).tokens).toContain("spec");
	});

	it("does not fire inside a longer word", () => {
		// "latest", "digital" and "guide" used to pull in test, git and ui words.
		const tokens = expandQuery("the latest digital guide", BUILTIN_ALIASES).tokens;
		expect(tokens).not.toContain("spec");
		expect(tokens).not.toContain("git");
		expect(tokens).not.toContain("ui");
	});

	it("keeps the cross-format pairs apart", () => {
		// docx's description says "Do NOT use for PDFs", so a pdf query must not become docx.
		const pdf = expandQuery("convert this to a pdf", BUILTIN_ALIASES).tokens;
		expect(pdf).toContain("pdf");
		expect(pdf).not.toContain("docx");
		expect(expandQuery("word file", BUILTIN_ALIASES).tokens).not.toContain("filesystem");
	});

	it("keeps the raw tokens so an exact name still matches", () => {
		const expanded = expandQuery("xlsx", BUILTIN_ALIASES);
		expect(expanded.tokens).toContain("xlsx");
	});

	it("lets user aliases win key by key", () => {
		const aliases = effectiveAliases({ xlsx: ["table"], 表格: ["grid"] });
		expect(aliases["xlsx"]).toEqual(["table"]);
		expect(aliases["表格"]).toEqual(["grid"]);
		expect(aliases["pdf"]).toBe(BUILTIN_ALIASES["pdf"]);
	});
});
