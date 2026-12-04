import { describe, expect, it } from "vitest";
import { BUILTIN_ALIASES, expandQuery } from "../src/aliases.ts";
import { tokenize } from "../src/tokenize.ts";

describe("tokenize", () => {
	it("splits camelCase and hyphens", () => {
		expect(tokenize("buildCliApp")).toEqual(["build", "cli", "app"]);
		expect(tokenize("dart-build-cli")).toEqual(["dart", "build", "cli"]);
	});

	it("turns CJK runs into 2-grams plus the whole run", () => {
		const tokens = tokenize("单元测试");
		expect(tokens).toContain("单元");
		expect(tokens).toContain("测试");
		expect(tokens.join(" ")).toContain("单元测试");
	});

	it("drops single-character ASCII words", () => {
		expect(tokenize("a go x")).toEqual(["go"]);
	});

	it("deduplicates while keeping first-seen order", () => {
		expect(tokenize("pdf PDF pdf")).toEqual(["pdf"]);
	});

	it("handles mixed scripts in one pass", () => {
		const tokens = tokenize("生成 Excel 表格");
		expect(tokens).toContain("excel");
		expect(tokens).toContain("表格");
	});
});


describe("tokenize regressions", () => {
	it("folds accents so café meets cafe", () => {
		expect(tokenize("café")).toEqual(["cafe"]);
		expect(tokenize("résumé")).toEqual(["resume"]);
		expect(tokenize("naïve")).toEqual(["naive"]);
	});

	it("splits an acronym from the word that follows it", () => {
		expect(tokenize("HTTPServer")).toEqual(["http", "server"]);
	});

	it("keeps digits attached to the word they belong to", () => {
		expect(tokenize("i18n")).toEqual(["i18n"]);
		expect(tokenize("x2024")).toEqual(["x2024"]);
	});
});

describe("expandQuery regressions", () => {
	it("tokenizes alias values instead of scoring them as one word", () => {
		const query = expandQuery("code review", { "code review": ["peer review", "tl;dr"] });
		expect(query.tokens).toContain("peer");
		expect(query.tokens).toContain("review");
		expect(query.tokens).toContain("tl");
		expect(query.tokens).toContain("dr");
	});

	it("keeps an alias value with digits whole", () => {
		expect(expandQuery("localize", { localize: ["i18n"] }).tokens).toContain("i18n");
	});
});
describe("expandQuery", () => {
	it("appends English tokens for a matched alias key", () => {
		const query = expandQuery("单元测试", BUILTIN_ALIASES);
		expect(query.tokens).toContain("unit");
		expect(query.tokens).toContain("test");
	});

	it("matches alias keys inside a longer sentence", () => {
		expect(expandQuery("帮我写单元测试", BUILTIN_ALIASES).tokens).toContain("unit");
	});

	it("returns plain tokens when no alias matches", () => {
		expect(expandQuery("xlsx", {}).tokens).toEqual(tokenize("xlsx"));
	});

	it("reports CJK runs as phrases", () => {
		expect(expandQuery("单元测试", {}).phrases).toContain("单元测试");
	});

	it("covers the documented dimensions", () => {
		const keys = Object.keys(BUILTIN_ALIASES).map((key) => key.toLowerCase());
		for (const key of ["测试", "调试", "文档", "表格", "演示", "pdf", "浏览器", "截图", "重构", "评审", "部署", "性能", "安全", "数据库", "前端", "后端", "设计"]) {
			expect(keys).toContain(key);
		}
	});
});