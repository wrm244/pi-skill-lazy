import { escapeRegExp } from "./text.ts";
import { hanPhrases, tokenize } from "./tokenize.ts";

/** What a raw query turns into: tokens to score with, and CJK phrases worth extra weight. */
export interface ExpandedQuery {
	/** Every token to score with, the query's own first and the alias words after them. */
	tokens: string[];
	/** Whole runs of CJK characters from the query, matched as phrases. */
	phrases: string[];
	/** The trimmed query as typed, used for whole-name matching. */
	text: string;
	/** Tokens that came from the query itself; the rest arrived through the alias table. */
	literal: Set<string>;
}

/**
 * Query fragments and the English words they should also match.
 *
 * Keys are matched as substrings of the lowercased query, so both Chinese phrases and
 * English synonyms work. The table is only a starting point: users extend or override it
 * through `aliases` in `skill-lazy.json`.
 */
export const BUILTIN_ALIASES: Record<string, string[]> = {
	// Chinese → English
	测试: ["test", "spec", "unit", "coverage"],
	单元测试: ["unit", "test"],
	集成测试: ["integration", "test"],
	调试: ["debug", "bug", "error", "troubleshoot"],
	报错: ["error", "bug", "debug"],
	文档: ["doc", "documentation", "docx", "word", "write"],
	写作: ["write", "documentation", "doc"],
	表格: ["spreadsheet", "excel", "xlsx", "csv", "sheet"],
	表: ["spreadsheet", "table", "xlsx"],
	图: ["chart", "diagram", "draw", "image"],
	演示: ["slide", "slides", "presentation", "pptx", "deck"],
	スライド: ["slide", "slides", "pptx"],
	プレゼン: ["presentation", "pptx"],
	表計算: ["spreadsheet", "xlsx"],
	文書: ["document", "docx"],
	문서: ["document", "docx"],
	슬라이드: ["slide", "pptx"],
	스프레드시트: ["spreadsheet", "xlsx"],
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
	翻译: ["translation", "language"],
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
	审查: ["review", "audit", "critique"],
	验证: ["verify", "verification", "validate", "check"],
	完成: ["complete", "finish", "done", "verify"],
	预览: ["preview", "showcase", "catalog"],
	复查: ["review", "recheck", "verify"],
	提交信息: ["commit", "message", "convention"],
	规范: ["convention", "style", "standard", "lint"],
	排版: ["typography", "formatting", "spacing"],
	润色: ["polish", "rewrite", "edit"],
	改写: ["rewrite", "paraphrase", "edit"],
	去味: ["humanize", "natural", "rewrite"],
	文案: ["copy", "copywriting", "text"],
	摘要: ["summary", "summarize", "abstract"],
	报告: ["report", "document", "docx", "summary"],
	演示文稿: ["presentation", "slide", "pptx", "deck"],
	电子表格: ["spreadsheet", "excel", "xlsx"],
	单元格: ["cell", "sheet", "xlsx"],
	提取: ["extract", "parse", "read"],
	模板: ["template", "scaffold", "boilerplate"],
	填充: ["fill", "template", "populate"],
	合并: ["merge", "combine", "join"],
	拆分: ["split", "separate", "divide"],
	压缩: ["compress", "zip", "shrink"],
	路由: ["routing", "router", "navigation"],
	国际化: ["i18n", "localization", "locale"],
	本地化: ["localization", "i18n", "locale"],
	布局: ["layout", "responsive", "flex", "overflow"],
	溢出: ["overflow", "layout", "constraint"],
	响应式: ["responsive", "layout", "breakpoint"],
	自适应: ["responsive", "adaptive", "layout"],
	模式匹配: ["pattern", "matching", "destructuring", "switch"],
	解构: ["destructuring", "pattern", "matching"],
	构造函数: ["constructor", "class", "initializer"],
	主构造函数: ["primary", "constructor", "class"],
	覆盖率: ["coverage", "lcov", "report"],
	静态分析: ["analyze", "analysis", "lint", "diagnostic"],
	分析: ["analyze", "analysis", "inspect"],
	依赖: ["dependency", "dependencies", "package"],
	版本冲突: ["conflict", "version", "resolution"],
	冲突: ["conflict", "clash", "resolve"],
	打包: ["build", "bundle", "package"],
	构建: ["build", "compile", "bundle"],
	编译: ["compile", "build", "toolchain"],
	内存: ["memory", "leak", "profile"],
	并发: ["concurrency", "parallel", "async"],
	异步: ["async", "await", "concurrent"],
	模拟: ["mock", "fake", "stub", "simulate"],
	桩: ["stub", "mock", "fake"],
	断言: ["assert", "expect", "matcher"],
	视觉: ["vision", "visual", "image", "design"],
	自动化: ["automation", "automate", "script"],
	点击: ["click", "tap", "interact"],
	架构: ["architecture", "design", "layer"],
	架构图: ["diagram", "architecture", "drawio"],
	时序图: ["diagram", "sequence", "drawio"],
	绘图: ["draw", "diagram", "mermaid"],
	路径: ["path", "directory", "filesystem"],
	分层: ["layer", "architecture", "structure"],
	检索: ["search", "retrieval", "grep", "find"],
	抓取: ["scrape", "crawl", "fetch"],
	爬虫: ["crawler", "scrape", "spider"],
	迁移: ["migration", "migrate", "schema"],
	接口: ["api", "endpoint", "interface"],
	微服务: ["microservice", "service", "api"],
	队列: ["queue", "job", "worker"],
	定时任务: ["cron", "schedule", "job"],
	服务器: ["server", "backend", "service", "daemon"],
	容器: ["docker", "container", "image"],
	镜像: ["docker", "image", "container"],
	流水线: ["pipeline", "ci", "workflow"],
	监控: ["monitor", "observability", "metric"],
	指标: ["metric", "telemetry", "observability"],
	告警: ["alert", "monitor", "incident"],
	故障: ["incident", "outage", "debug", "postmortem"],
	复盘: ["postmortem", "retrospective", "review"],
	诊断: ["diagnose", "doctor", "diagnostic", "health"],
	排查: ["debug", "investigate", "troubleshoot", "diagnose"],
	子代理: ["subagent", "agent", "delegate"],
	分支: ["branch", "merge", "worktree"],
	收尾: ["finish", "wrap", "merge", "cleanup"],
	工作流: ["workflow", "pipeline", "yaml"],
	会话: ["session", "conversation", "context"],
	密钥: ["secret", "key", "credential"],
	提示词: ["prompt", "instruction", "system"],
	上下文: ["context", "window", "prompt"],
	缓存命中: ["cache", "hit", "miss"],
	启动: ["startup", "boot", "load"],
	安装: ["install", "setup", "package"],
	卸载: ["uninstall", "remove", "package"],
	升级: ["upgrade", "update", "version"],
	文档生成: ["document", "generate", "docx"],
	电子书: ["ebook", "book", "epub"],
	字幕: ["subtitle", "caption", "srt"],
	转录: ["transcribe", "transcript", "speech"],
	语音: ["voice", "speech", "tts"],
	人声: ["voice", "speech", "audio"],

	// English synonym keys (all lowercase; matching is case-insensitive)
	bug: ["debug", "error", "fix"],
	fix: ["debug", "bug", "error"],
	error: ["debug", "bug", "fix"],
	excel: ["xlsx", "csv", "spreadsheet", "sheet"],
	spreadsheet: ["excel", "xlsx", "csv", "sheet"],
	powerpoint: ["pptx", "slides", "presentation", "deck"],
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
	test: ["spec", "unit", "integration"],
	doc: ["documentation", "readme"],
	pdf: ["extract"],
	document: ["doc"],
	json: ["yaml", "config", "schema"],
	yaml: ["json", "config", "frontmatter"],
	config: ["configuration", "settings", "json"],
	memory: ["context", "cache", "recall"],
	context: ["memory", "window", "prompt"],
	parallel: ["concurrent", "batch", "async"],
	daemon: ["service", "server", "background"],
	markdown: ["md", "doc", "text"],
	csv: ["tsv", "spreadsheet", "sheet"],
	html: ["web", "css", "markup"],
	ux: ["design", "ui", "usability"],
	animation: ["motion", "transition", "css"],
	math: ["formula", "latex", "equation"],
	email: ["mail", "message", "smtp"],
	notes: ["note", "meeting", "minutes"],
	meeting: ["notes", "minutes", "summary"],
	game: ["canvas", "graphics", "play"],
	typescript: ["node", "npm", "js"],
	react: ["component", "frontend", "ui"],
	node: ["npm", "javascript", "backend"],
	npm: ["node", "package", "publish"],
	python: ["pip", "pytest", "script"],
	rust: ["cargo", "crate"],
	go: ["golang", "module"],
	java: ["gradle", "maven", "jvm"],
	kotlin: ["android", "jvm"],
	swift: ["ios", "xcode"],
	android: ["kotlin", "mobile"],
	ios: ["swift", "mobile"],
	docker: ["container", "image", "deploy"],
	kubernetes: ["k8s", "cluster", "deploy"],
	nginx: ["server", "proxy", "config"],
	ssh: ["remote", "shell", "server"],
	github: ["pr", "review", "ci"],
	ci: ["pipeline", "workflow", "build"],
	cd: ["deploy", "release", "pipeline"],
	devops: ["ci", "deploy", "infra", "ops"],
	infra: ["infrastructure", "deploy", "terraform"],
	terraform: ["infra", "cloud", "deploy"],
	aws: ["cloud", "deploy", "infra"],
	azure: ["cloud", "deploy", "infra"],
	gcp: ["cloud", "deploy", "infra"],
	ml: ["machine", "learning", "model"],
	ai: ["llm", "model", "prompt"],
	llm: ["model", "prompt", "ai"],
	rag: ["retrieval", "embedding", "vector"],
	vector: ["embedding", "search", "rag"],
	orm: ["database", "model", "sql"],
	migration: ["schema", "database", "migrate"],
	queue: ["job", "worker", "async"],
	cron: ["schedule", "job", "timer"],
	monitor: ["observability", "metric", "alert"],
	alert: ["monitor", "incident", "notify"],
	incident: ["outage", "postmortem", "debug"],
	logging: ["log", "trace", "debug"],
	benchmark: ["perf", "measure", "profile"],
	profile: ["perf", "profil", "benchmark"],
	secret: ["credential", "vault", "key"],
	encrypt: ["crypto", "cipher", "security"],
	i18n: ["localization", "locale"],
	l10n: ["localization", "locale"],
	a11y: ["accessibility", "aria", "screen"],
	accessibility: ["a11y", "aria", "screen"],
	tdd: ["test", "unit", "spec", "coverage"],
	bdd: ["test", "spec", "scenario"],
	e2e: ["integration", "test", "browser"],
	qa: ["test", "quality", "check"],
	cr: ["review", "audit"],
	pr: ["review", "merge", "pull"],
	wt: ["worktree", "branch", "git"],
	sdk: ["library", "api", "client"],
	cdn: ["cache", "edge", "static"],
	ffi: ["binding", "native", "ffigen"],
	jni: ["binding", "native", "android"],
	wasm: ["webassembly", "native", "compile"],
	ffmpeg: ["video", "audio", "transcode"],
	docx: ["document", "word", "pdf"],
	ppt: ["pptx", "slide", "presentation", "deck"],
	xls: ["xlsx", "excel", "spreadsheet"],
	keynote: ["slide", "presentation", "deck"],
	md: ["markdown", "doc", "text"],
	changelog: ["release", "version", "commit"],
	release: ["deploy", "publish", "changelog"],
	deploy: ["release", "publish", "ship", "ci"],
};

/**
 * Tokenize a query and add the English word for every alias key it contains.
 *
 * Aliases never replace the original text: the raw tokens stay, so an exact skill name
 * match keeps working. Both `BUILTIN_ALIASES` and a user's `aliases` go through here. The
 * literal set lets the ranker weigh an alias word below the word the person actually used,
 * which is what stops a broad alias from outranking an exact name hit.
 */
const HAN = /\p{Script=Han}/u;


/**
 * Does this query contain the alias key?
 *
 * Han keys stay substring matches, which is what makes "把这个表格转成图片" work without
 * tokenizing Chinese words. Latin keys have to sit on word boundaries: plain substring
 * matching made "latest" fire the `test` alias and "guide" fire `ui`.
 */
/** Compiled key patterns, kept because every search tests every key against the query. */
const keyPatterns = new Map<string, RegExp>();
const KEY_PATTERN_LIMIT = 1024;

function matchesKey(query: string, key: string): boolean {
	const lowered = key.toLowerCase();
	if (HAN.test(lowered)) return query.includes(lowered);
	let pattern = keyPatterns.get(lowered);
	if (!pattern) {
		pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(lowered)}([^a-z0-9]|$)`, "i");
		if (keyPatterns.size >= KEY_PATTERN_LIMIT) keyPatterns.clear();
		keyPatterns.set(lowered, pattern);
	}
	return pattern.test(query);
}

export function expandQuery(query: string, aliases: Record<string, string[]>): ExpandedQuery {
	const tokens = tokenize(query);
	const seen = new Set(tokens);
	const literal = new Set(tokens);

	for (const [key, words] of Object.entries(aliases)) {
		if (key.length === 0 || !matchesKey(query, key)) continue;
		for (const word of words) {
			// An alias value is a phrase as often as a word ("code review", "tl;dr"), and the text
			// side is tokenized, so the value has to be tokenized the same way or it never matches.
			for (const token of tokenize(word)) {
				if (seen.has(token)) continue;
				seen.add(token);
				tokens.push(token);
			}
		}
	}

	return { tokens, phrases: hanPhrases(query), text: query.trim(), literal };
}

/** User aliases win over the built-in table, key by key. */
export function effectiveAliases(user: Record<string, string[]>): Record<string, string[]> {
	return { ...BUILTIN_ALIASES, ...user };
}