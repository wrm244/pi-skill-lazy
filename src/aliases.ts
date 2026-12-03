import { hanPhrases, tokenize } from "./tokenize.ts";

/** What a raw query turns into: tokens to score with, and CJK phrases worth extra weight. */
export interface ExpandedQuery {
	tokens: string[];
	phrases: string[];
}

/**
 * Query fragments and the English words they should also match.
 *
 * Keys are matched as substrings of the lowercased query, so both Chinese phrases and
 * English synonyms work. The table is only a starting point: users extend or override it
 * through `aliases` in `skill-router.json`.
 */
export const BUILTIN_ALIASES: Record<string, string[]> = {
	// Chinese → English
	测试: ["test", "spec", "unit", "coverage"],
	单元测试: ["unit", "test"],
	集成测试: ["integration", "test"],
	调试: ["debug", "bug", "error", "troubleshoot"],
	报错: ["error", "bug", "debug"],
	文档: ["doc", "documentation", "readme", "write"],
	写作: ["write", "documentation", "doc"],
	表格: ["spreadsheet", "excel", "xlsx", "csv", "sheet"],
	演示: ["slide", "slides", "presentation", "pptx", "deck"],
	幻灯片: ["slide", "slides", "presentation", "pptx"],
	浏览器: ["browser", "web", "automation", "playwright"],
	网页: ["web", "browser", "html", "http"],
	截图: ["screenshot", "capture", "image"],
	重构: ["refactor", "restructure", "cleanup"],
	评审: ["review", "audit", "critique"],
	代码审查: ["review", "audit"],
	部署: ["deploy", "release", "publish", "ci"],
	发布: ["publish", "release", "deploy"],
	性能: ["performance", "perf", "benchmark", "profil"],
	安全: ["security", "secure", "vulnerability", "audit"],
	数据库: ["database", "sql", "query", "schema", "db"],
	前端: ["frontend", "ui", "css", "html", "layout"],
	后端: ["backend", "api", "server", "endpoint"],
	设计: ["design", "ui", "ux", "layout", "architecture"],
	界面: ["ui", "layout", "design"],
	图表: ["chart", "graph", "plot", "mermaid"],
	流程图: ["diagram", "flow", "mermaid", "drawio"],
	图像: ["image", "picture", "photo"],
	视频: ["video", "movie", "clip"],
	音频: ["audio", "voice", "speech"],
	翻译: ["translate", "translation", "localization", "i18n"],
	总结: ["summarize", "summary", "digest"],
	研究: ["research", "search", "investigate"],
	搜索: ["search", "grep", "find"],
	命令行: ["cli", "shell", "terminal", "command"],
	插件: ["plugin", "extension", "hook"],
	技能: ["skill", "prompt", "agent"],
	智能体: ["agent", "subagent", "delegate"],
	计划: ["plan", "planning", "spec"],
	需求: ["spec", "requirement", "design"],
	头脑风暴: ["brainstorm", "idea", "design"],
	提交: ["commit", "git", "changelog"],
	日志: ["log", "logging", "debug"],
	缓存: ["cache", "caching", "memo"],
	并行: ["parallel", "concurrent", "concurrency"],
	加密: ["encrypt", "crypto", "security"],
	认证: ["auth", "login", "token", "oauth"],
	权限: ["permission", "access", "role"],
	部署清单: ["deploy", "release", "checklist"],
	安卓: ["android", "kotlin"],
	桌面: ["desktop", "electron", "gui"],
	游戏: ["game", "canvas", "graphics"],
	动画: ["animation", "motion", "transition"],
	数学: ["math", "formula", "latex"],
	公式: ["formula", "math", "latex"],
	会议: ["meeting", "notes", "minutes"],
	笔记: ["note", "notes", "doc"],
	邮件: ["email", "mail", "message"],
	合同: ["contract", "legal", "doc"],
	法律: ["legal", "contract", "compliance"],
	合规: ["compliance", "audit", "legal"],

	// English synonym keys (all lowercase; matching is case-insensitive)
	bug: ["debug", "error", "fix"],
	fix: ["debug", "bug", "error"],
	error: ["debug", "bug", "fix"],
	excel: ["xlsx", "csv", "spreadsheet", "sheet"],
	spreadsheet: ["excel", "xlsx", "csv", "sheet"],
	slides: ["slide", "pptx", "presentation", "deck"],
	pptx: ["slide", "slides", "presentation", "deck"],
	presentation: ["slide", "slides", "pptx", "deck"],
	chart: ["graph", "plot", "mermaid", "diagram"],
	graph: ["chart", "plot", "diagram"],
	diagram: ["mermaid", "drawio", "flow", "chart"],
	image: ["picture", "photo", "screenshot", "vision"],
	picture: ["image", "photo"],
	video: ["movie", "clip", "ffmpeg"],
	audio: ["voice", "speech", "tts"],
	voice: ["audio", "speech", "tts"],
	translate: ["translation", "localization", "i18n"],
	localization: ["i18n", "translate", "l10n"],
	summarize: ["summary", "digest", "tl;dr"],
	research: ["search", "investigate", "explore"],
	cli: ["command", "shell", "terminal"],
	terminal: ["shell", "cli", "command"],
	plugin: ["extension", "hook", "package"],
	extension: ["plugin", "hook"],
	skill: ["prompt", "agent"],
	agent: ["subagent", "delegate"],
	subagent: ["agent", "delegate", "worker"],
	plan: ["planning", "spec", "design"],
	spec: ["plan", "requirement", "design"],
	brainstorm: ["design", "idea", "spec"],
	commit: ["git", "changelog", "diff"],
	git: ["commit", "branch", "merge"],
	review: ["audit", "critique", "pr"],
	audit: ["review", "security", "check"],
	security: ["auth", "vulnerability", "secure"],
	auth: ["login", "token", "oauth", "permission"],
	database: ["sql", "query", "schema", "db"],
	sql: ["database", "query", "schema"],
	api: ["http", "rest", "endpoint", "server"],
	http: ["api", "request", "fetch", "rest"],
	ui: ["frontend", "css", "layout", "design"],
	css: ["style", "layout", "frontend"],
	frontend: ["ui", "css", "html", "react"],
	backend: ["api", "server", "endpoint"],
	refactor: ["restructure", "cleanup", "improve"],
	performance: ["perf", "benchmark", "profil", "slow"],
	debug: ["bug", "error", "trace", "log"],
	test: ["spec", "unit", "integration", "coverage"],
	doc: ["documentation", "readme", "docx", "pdf"],
	pdf: ["document", "extract", "docx"],
	document: ["doc", "pdf", "docx"],
	file: ["path", "filesystem", "directory"],
	json: ["yaml", "config", "schema"],
	yaml: ["json", "config", "frontmatter"],
	config: ["configuration", "settings", "json"],
	memory: ["context", "cache", "recall"],
	context: ["memory", "window", "prompt"],
	parallel: ["concurrent", "batch", "async"],
	daemon: ["service", "server", "background"],
	deploy: ["release", "publish", "ship", "ci"],
	release: ["deploy", "publish", "changelog"],
	changelog: ["release", "version", "commit"],
	design: ["ui", "ux", "layout", "architecture"],
	ux: ["design", "ui", "usability"],
	animation: ["motion", "transition", "css"],
	math: ["formula", "latex", "equation"],
	email: ["mail", "message", "smtp"],
	notes: ["note", "meeting", "minutes"],
	meeting: ["notes", "minutes", "summary"],
	game: ["canvas", "graphics", "play"],
	dart: ["flutter", "pub"],
	flutter: ["dart", "widget"],
	python: ["pip", "pytest", "script"],
	typescript: ["node", "npm", "js"],
};

/**
 * Tokenize a query and add the English word for every alias key it contains.
 *
 * Aliases never replace the original text: the raw tokens stay, so an exact skill name
 * match keeps working. Both `BUILTIN_ALIASES` and a user's `aliases` go through here.
 */
const HAN = /\p{Script=Han}/u;

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Does this query contain the alias key?
 *
 * Han keys stay substring matches, which is what makes "把这个表格转成图片" work without
 * tokenizing Chinese words. Latin keys have to sit on word boundaries: plain substring
 * matching made "latest" fire the `test` alias and "guide" fire `ui`.
 */
function matchesKey(query: string, key: string): boolean {
	const lowered = key.toLowerCase();
	if (HAN.test(lowered)) return query.includes(lowered);
	return new RegExp(`(^|[^a-z0-9])${escapeRegExp(lowered)}([^a-z0-9]|$)`, "i").test(query);
}

export function expandQuery(query: string, aliases: Record<string, string[]>): ExpandedQuery {
	const tokens = tokenize(query);
	const seen = new Set(tokens);

	for (const [key, words] of Object.entries(aliases)) {
		if (key.length === 0 || !matchesKey(query, key)) continue;
		for (const word of words) {
			const token = word.toLowerCase();
			if (token.length === 0 || seen.has(token)) continue;
			seen.add(token);
			tokens.push(token);
		}
	}

	return { tokens, phrases: hanPhrases(query) };
}

/** User aliases win over the built-in table, key by key. */
export function effectiveAliases(user: Record<string, string[]>): Record<string, string[]> {
	return { ...BUILTIN_ALIASES, ...user };
}