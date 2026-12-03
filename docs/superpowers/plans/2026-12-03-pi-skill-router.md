# pi-skill-router 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 subagent-driven-development（推荐）或 executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 让 Pi 系统提示里的 skills 段体积与已安装 skill 数量无关——只常驻少量点名的 skill，其余由一个可检索的 `skill` 工具按需取用，同时保证用户在聊天窗里仍能指定与搜索 skill。

**架构：** 一个 Pi 扩展订阅 `before_agent_start`，每轮用纯函数 `buildCatalog()` 把宿主给的 `systemPromptOptions.skills` 分成「常驻」与「隐藏」两组，把常驻写回 `skills`，把隐藏的换成一条 `skill_router` section；另注册一个 `skill` 工具（search/list/load）与 `/skills` 系列命令，两者共用同一份纯函数实现。`load` 只返回路径，正文由模型自己 `read`。

**技术栈：** TypeScript（ESM，jiti 加载）、Vitest、typebox（宿主提供）、Node 22 内置 `node:fs` / `node:path`。零运行时依赖。

**规格：** `docs/specs/2026-12-03-skill-router-design.md`（实现前必读，本计划的论证依据都在那里）

## 全局约束

- Node `>=22.19`；`package.json` 必须 `"type": "module"`；扩展入口是 `.ts`，由宿主 jiti 直接加载，不需要预编译。
- **只用宿主提供的 peer**：`typebox`、`@earendil-works/pi-ai`、`@earendil-works/pi-coding-agent`。`peerDependencies` 一律写 `"*"`，绝不能出现在 `dependencies`（规格 6.1）。`devDependencies` 可以钉版本，仅用于本机 typecheck。
- 面向模型的文案（section 内容、工具 description / promptSnippet / promptGuidelines、工具返回值）**一律英文**；命令输出与 README 可中文。
- `alwaysList` 默认 `["brainstorming", "systematic-debugging", "test-driven-development", "verification-before-completion", "writing-plans"]`，名字不存在时静默忽略。
- `alwaysListPatterns` 默认 `[]`；glob **只匹配 `name`**，不支持 `pkg:` 形式（宿主 `Skill` 里没有可靠包名）。
- 热路径零文件 IO：`before_agent_start` 里只做内存计算。tags 只在**第一次 `search`** 时懒读 `SKILL.md` 前 4KB。
- `before_agent_start` 必须**幂等**：每轮从 `event.systemPromptOptions.skills`（宿主传入的是基础列表）重新计算，不在上一轮结果上叠加。
- 不修改宿主行为：不碰 `/skill:` 展开、不改 frontmatter 语义、不写用户的 skill 文件。
- 提交粒度：每个任务一次 commit，消息用 `feat:` / `test:` / `docs:` 前缀。

## 审查重点（Review Focus）

1. **隐藏集合为空**（用户装的 skill 少于 `listAllBelow`、或白名覆盖了全部）——期望：不产出 `skill_router` section、不过滤 `skills`，甚至提示里连一个 skill 名都不许丢。最可能的失败是"过滤后 `skills: []` 让模型彻底看不见任何 skill"。
2. **同名 skill 出现在多个来源**（`~/.pi/agent/skills` 与 npm 包里同名）——期望：不崩溃，`byName` 取第一个，`/skills` 能看出两个来源。
3. **`description` 含换行、超长（952 字符）或含 `<` `&`**——期望：进 section 与工具输出时被截断/清洗，不破坏 XML 结构、不把提示撑爆。
4. **配置文件损坏或字段类型错误**（`{"maxSearchResults": "5"}`、`{"aliases": []}`、注释、尾逗号）——期望：该字段回默认值 + `notify` 提示一次，会话继续。
5. **查询没用或没命中**（空串、纯符号 `"???"`、拼错 `xlsxx`、`load` 不存在的名字）——期望：返回可读的"没找到 + 候选"，而不是空字符串或抛错。

## 文件结构

| 文件 | 职责 |
|---|---|
| `package.json` | 包元数据 + `pi.extensions` + scripts + peers |
| `tsconfig.json` | 仅 typecheck（`noEmit`），module NodeNext |
| `.gitignore` | `node_modules/` `dist/` `coverage/` |
| `src/config.ts` | `RouterConfig` 类型、默认值、路径解析、浅合并、读文件降级 |
| `src/catalog.ts` | `buildCatalog()`：常驻/隐藏/分组/退化判定、glob 匹配 |
| `src/aliases.ts` | `BUILTIN_ALIASES` 别名表（60~120 条） |
| `src/tokenize.ts` | `tokenize()` 与 `expandQuery()`（ASCII 分词 + CJK 2-gram） |
| `src/tags.ts` | `parseTagsFromFrontmatter()` + `TagCache`（懒读前 4KB） |
| `src/search.ts` | `searchSkills()`：加权评分、idf、确定性排序、编辑距离兜底 |
| `src/section.ts` | `renderSkillSection()`：生成 `skill_router` section 文案 |
| `src/tool.ts` | `skill` 工具的 schema、execute 与三个纯格式化函数 |
| `src/commands.ts` | `/skills`、`/skills search|stats|reload|init` 的 handler |
| `extensions/skill-router.ts` | 唯一入口：装配 state、订阅事件、注册工具与命令 |
| `test/*.test.ts` | 每个模块一份，另有 `test/integration.test.ts` |

---

### 任务 1：项目骨架 + 配置模块

**文件：**
- 创建：`package.json`、`tsconfig.json`、`.gitignore`、`src/config.ts`
- 测试：`test/config.test.ts`

**接口（后续任务依赖这些签名，逐字使用）：**

```ts
export interface RouterConfig {
  enabled: boolean;
  alwaysList: string[];
  alwaysListPatterns: string[];
  alwaysHide: string[];
  listAllBelow: number;
  maxSearchResults: number;
  aliases: Record<string, string[]>;
  debug: boolean;
}
export const DEFAULT_CONFIG: RouterConfig;
export function resolveConfigPath(agentDir: string): string;   // env PI_SKILL_ROUTER_CONFIG 优先，否则 join(agentDir, "skill-router.json")
export function mergeConfig(user: unknown): RouterConfig;       // 数组整体替换；aliases 按键合并，用户键覆盖内置同名键
export function loadConfig(path: string): { config: RouterConfig; error?: string };  // 不抛
export function writeDefaultConfig(path: string): void;         // 已存在则不动
```

- [ ] **步骤 1：编写失败的测试**

```ts
// test/config.test.ts
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, loadConfig, mergeConfig, writeDefaultConfig } from "../src/config.ts";

it("缺省字段回落到默认值", () => {
  const c = mergeConfig({ alwaysList: ["a"] });
  expect(c.alwaysList).toEqual(["a"]);
  expect(c.listAllBelow).toBe(DEFAULT_CONFIG.listAllBelow);
});

it("数组字段整体替换，不与默认值拼接", () => {
  expect(mergeConfig({ alwaysHide: ["x"] }).alwaysHide).toEqual(["x"]);
});

it("aliases 按键合并且用户键覆盖同名键", () => {
  const c = mergeConfig({ aliases: { 测试: ["spec"] } });
  expect(c.aliases["测试"]).toEqual(["spec"]);
  expect(Object.keys(c.aliases).length).toBeGreaterThan(1);
});

it("非法 JSON 返回默认值并给出 error，不抛", () => {
  const r = loadConfig("/nonexistent/skill-router.json");
  expect(r.config).toEqual(DEFAULT_CONFIG);
  expect(r.error).toBeTypeOf("string");
});

it("数值字段类型错误时回默认值", () => {
  // 写入 {"maxSearchResults": "5"} 后
  // expect(r.config.maxSearchResults).toBe(DEFAULT_CONFIG.maxSearchResults)
  // expect(r.error).toContain("maxSearchResults")
});

it("writeDefaultConfig 不覆盖已存在的文件", () => {
  // 已有内容写入后再调用，内容不变
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/config.test.ts`
预期：FAIL，报 `Failed to load ../src/config.ts`（模块不存在）

- [ ] **步骤 3：写 `package.json` / `tsconfig.json` / `.gitignore`**

`package.json` 关键字段（逐字）：`"name": "pi-skill-router"`、`"version": "0.1.0"`、`"type": "module"`、`"keywords": ["pi-package", "skills", "context-window", "router"]`、`"pi": { "extensions": ["./extensions/skill-router.ts"] }`、`"files": ["extensions", "src", "README.md", "CHANGELOG.md"]`、`scripts.test = "vitest run"`、`scripts.typecheck = "tsc --noEmit"`。
`peerDependencies`: `typebox`、`@earendil-works/pi-ai`、`@earendil-works/pi-coding-agent`，全部 `"*"`。
`devDependencies`: `vitest`、`typescript`、`@types/node`，以及上述三个包（只为本机类型解析，可钉 1.7.0）。

- [ ] **步骤 4：在 `src/config.ts` 中实现上述六个导出**

实现要点：`mergeConfig` 逐字段做类型守卫，类型不符就 `notify` 不了（纯函数）——把不符的字段名收集进 `warnings: string[]` 由调用方决定是否提示；`loadConfig` 内部 try/catch 包住 `readFileSync` 与 `JSON.parse`，任何异常都返回 `DEFAULT_CONFIG` + `error`。

- [ ] **步骤 5：运行测试验证通过**

运行：`npx vitest run test/config.test.ts`
预期：6 passed

- [ ] **步骤 6：Commit**

```bash
git add package.json tsconfig.json .gitignore src/config.ts test/config.test.ts
git commit -m "feat: scaffold package and config loader"
```

---

### 任务 2：目录分层（catalog）

**文件：**
- 创建：`src/catalog.ts`
- 测试：`test/catalog.test.ts`

**接口：**

```ts
import type { Skill } from "@earendil-works/pi-coding-agent";

export interface SkillGroup { source: string; skills: Skill[] }
export interface Catalog {
  all: Skill[];              // 不含 disableModelInvocation
  listed: Skill[];
  hidden: Skill[];
  byName: Map<string, Skill>;   // 同名取第一个
  groups: SkillGroup[];         // 按 source 排序，组内按 name 排序
  degenerate: boolean;          // true = 全部常驻，不产出 section
}
export function matchesPattern(name: string, pattern: string): boolean;  // 只认 '*'，其它字符转义
export function buildCatalog(skills: Skill[], config: RouterConfig): Catalog;
```

判定顺序（照规格 6.2）：`disableModelInvocation` 剔除 → `alwaysHide` 剔除 → `skills.length <= listAllBelow` 或 `alwaysList` 命中总数 >= 候选总数 → 全常驻（`degenerate: true`）→ 命中 `alwaysList`/`alwaysListPatterns` 进常驻 → 其余进 `hidden`。

- [ ] **步骤 1：编写失败的测试**

```ts
// test/catalog.test.ts —— 用 makeSkill(name, source, extra?) 造 fixture
it("disableModelInvocation 的 skill 既不常驻也不进检索", ...);       // all 与 byName 都查不到
it("名字命中 alwaysList 时进常驻", ...);
it("glob dart-* 命中全部 dart 系 skill", () => {
  expect(matchesPattern("dart-add-unit-test", "dart-*")).toBe(true);
  expect(matchesPattern("pdf", "dart-*")).toBe(false);
  expect(matchesPattern("a.b", "a.b")).toBe(true);   // '.' 不被当通配
});
it("alwaysHide 优先于 alwaysList", ...);
it("enabled=false 时全部常驻且 degenerate", ...);
it("候选总数 <= listAllBelow 时全部常驻", ...);
it("隐藏集合为空时 degenerate=true", ...);
it("同名 skill 不丢，byName 取第一个，groups 里两个来源都在", ...);
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/catalog.test.ts`
预期：FAIL，`../src/catalog.ts` 不存在

- [ ] **步骤 3：实现 `buildCatalog` 与 `matchesPattern`**

`matchesPattern` 用 `pattern.split("*").map(escapeRegExp).join(".*")` 构造 `^...$`，`i` 标志。

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/catalog.test.ts`
预期：8 passed

- [ ] **步骤 5：Commit**

```bash
git add src/catalog.ts test/catalog.test.ts
git commit -m "feat: split skills into listed and hidden catalogs"
```

---

### 任务 3：分词与别名展开

**文件：**
- 创建：`src/tokenize.ts`、`src/aliases.ts`
- 测试：`test/tokenize.test.ts`

**接口：**

```ts
export function tokenize(text: string): string[];   // 小写、去重、保持出现顺序
export interface ExpandedQuery { tokens: string[]; phrases: string[] }
export function expandQuery(query: string, aliases: Record<string, string[]>): ExpandedQuery;
export const BUILTIN_ALIASES: Record<string, string[]>;
```

分词规则：ASCII 按非字母数字切分，长度 ≥2 保留，同时拆 camelCase 与 `-`/`_`；CJK 连续汉字取 2-gram **并**把整段作为一个 phrase。
别名规则：对 `aliases` 的每个键，若小写查询包含该键，则把对应英文值追加进 `tokens`（不替换原文），去重。

`BUILTIN_ALIASES` 至少覆盖规格 6.5 列出的 17 个维度：测试、调试、文档、表格、演示、PDF、浏览器、截图、重构、评审、部署、性能、安全、数据库、前端、后端、设计。建议 60~120 条，同时收录中文键与英同义词键（例如 `"测试": ["test", "unit", "spec"]`、`"表格": ["spreadsheet", "excel", "xlsx", "sheet"]`）。

- [ ] **步骤 1：编写失败的测试**

```ts
it("拆 camelCase 与连字符", () => {
  expect(tokenize("buildCliApp")).toEqual(["build", "cli", "app"]);
  expect(tokenize("dart-build-cli")).toEqual(["dart", "build", "cli"]);
});
it("CJK 产生 2-gram 与整短语", () => {
  const t = tokenize("单元测试");
  expect(t).toContain("单元");
  expect(t).toContain("测试");
  expect(t.join(" ")).toContain("单元测试");
});
it("丢弃单字符 ASCII", () => expect(tokenize("a go x")).toEqual(["go"]));
it("别名命中追加英文 token", () => {
  const q = expandQuery("单元测试", BUILTIN_ALIASES);
  expect(q.tokens).toContain("unit");
  expect(q.tokens).toContain("test");
});
it("查询里的别名子串也能命中", () => {
  expect(expandQuery("帮我写单元测试", BUILTIN_ALIASES).tokens).toContain("unit");
});
it("无别名时保持原分词结果", ...);
it("内置别名覆盖 17 个维度", () => {
  for (const k of ["测试","调试","文档","表格","演示","pdf","浏览器","截图","重构","评审","部署","性能","安全","数据库","前端","后端","设计"])
    expect(Object.keys(BUILTIN_ALIASES).map((x) => x.toLowerCase())).toContain(k);
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/tokenize.test.ts`
预期：FAIL，模块不存在

- [ ] **步骤 3：实现 `tokenize` / `expandQuery` / `BUILTIN_ALIASES`**

汉字区间用 `/\p{Script=Han}/u` 判定，**不要**安装任何分词库。

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/tokenize.test.ts`
预期：7 passed

- [ ] **步骤 5：Commit**

```bash
git add src/tokenize.ts src/aliases.ts test/tokenize.test.ts
git commit -m "feat: add tokenizer and bilingual alias table"
```

---

### 任务 4：评分与排序（search）

**文件：**
- 创建：`src/search.ts`
- 测试：`test/search.test.ts`

**接口：**

```ts
export interface SearchOptions {
  max: number;
  aliases: Record<string, string[]>;
  tagsOf?: (skill: Skill) => string[];   // 缺省返回 []
}
export interface SearchHit { skill: Skill; score: number }
export function searchSkills(skills: Skill[], query: string, opts: SearchOptions): SearchHit[];
export function scoreSkill(skill: Skill, q: ExpandedQuery, idf: Map<string, number>, tags: string[]): number;
export function editDistance(a: string, b: string): number;
```

评分（规格 6.5 起点值）：`name` ×6（前缀命中 ×8）、tags ×3、`description` ×1（词边界命中 ×1.5）、phrase 命中 ×2；词频按 `1 + Math.log(tf)` 阻尼；整体乘 `idf = Math.log(1 + N / df)`。同分按 `skill.name` 升序；全为 0 分时，用 `editDistance(query, name) <= 2` 兜底。

- [ ] **步骤 1：编写失败的测试**

```ts
it("名字命中排在描述命中之前", ...);                 // name="xlsx" vs 描述里含 "spreadsheet"
it("同分按名字升序，结果确定", () => {
  const a = searchSkills(fixtures, "test", opts);
  const b = searchSkills([...fixtures].reverse(), "test", opts);
  expect(a.map((h) => h.skill.name)).toEqual(b.map((h) => h.skill.name));
});
it("中文短语经别名命中英文 skill", () => {
  expect(searchSkills(fixtures, "表格", opts).map((h) => h.skill.name)).toContain("xlsx");
});
it("idf 抑制到处出现的词", ...);                       // 10 个描述都含 "skill"，查询 "skill xlsx" 仍首选 xlsx
it("空查询返回空数组", () => expect(searchSkills(fixtures, "   ", opts)).toEqual([]));
it("零分时按名字编辑距离兜底", () => {
  expect(searchSkills(fixtures, "xlsxx", opts)[0].skill.name).toBe("xlsx");
});
it("max 生效", () => expect(searchSkills(fixtures, "test", { ...opts, max: 2 })).toHaveLength(2));
it("editDistance 基本正确", () => {
  expect(editDistance("xlsx", "xlsxx")).toBe(1);
  expect(editDistance("abc", "abc")).toBe(0);
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/search.test.ts`
预期：FAIL，模块不存在

- [ ] **步骤 3：实现 `searchSkills` / `scoreSkill` / `editDistance`**

`df` 按 token 在 `skills` 全体中出现的次数统计（只扫 name + description + tags，不读文件）。`tagsOf` 抛错时必须被吞掉（`try { } catch { return [] }`）。

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/search.test.ts`
预期：8 passed

- [ ] **步骤 5：Commit**

```bash
git add src/search.ts test/search.test.ts
git commit -m "feat: score and rank skills for search"
```

---

### 任务 5：懒加载 tags

**文件：**
- 创建：`src/tags.ts`
- 测试：`test/tags.test.ts`

**接口：**

```ts
export function parseTagsFromFrontmatter(text: string): string[];   // 只看头部 --- 之间的块，小写去重
export class TagCache {
  get(skill: Skill): string[];   // 失败返回 []，永不抛
  clear(): void;
}
```

解析规则（不引入 YAML 库）：取文本开头到第二个 `---` 之间的内容；匹配三类行——`tags: [a, b]`、`tags:\n  - a\n  - b`、`metadata:` 块内任意层级的 `tags:`/`keywords:`；同时也认 `keywords:` 同形。只读文件前 4096 字节。缓存键 `filePath`，值 `{ mtimeMs, tags }`。

- [ ] **步骤 1：编写失败的测试**

用 `node:fs` 在 `os.tmpdir()` 下写临时 fixture 文件。

```ts
it("解析行内数组", () => expect(parseTagsFromFrontmatter("---\ntags: [a, b]\n---\nbody")).toEqual(["a","b"]));
it("解析行列表", ...);                                  // tags:\n  - planning\n  - docs
it("解析 metadata 嵌套 tags", ...);                      // metadata:\n  hermes:\n    tags: [x]
it("没有 frontmatter 返回空数组", () => expect(parseTagsFromFrontmatter("# hi")).toEqual([]));
it("文件不存在返回空数组且不抛", ...);
it("第二次读取走缓存（文件删除后仍返回上次的值）", () => {
  const cache = new TagCache();
  const first = cache.get(skill);
  fs.unlinkSync(skill.filePath);
  expect(cache.get(skill)).toEqual(first);   // 只可能是缓存命中
});
it("clear() 后重新读盘", ...);
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/tags.test.ts`
预期：FAIL，模块不存在

- [ ] **步骤 3：实现 `parseTagsFromFrontmatter` 与 `TagCache`**

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/tags.test.ts`
预期：7 passed

- [ ] **步骤 5：Commit**

```bash
git add src/tags.ts test/tags.test.ts
git commit -m "feat: lazily read skill tags from frontmatter"
```

---

### 任务 6：section 渲染 + 常驻过滤接线

**文件：**
- 创建：`src/section.ts`、`extensions/skill-router.ts`
- 测试：`test/section.test.ts`、`test/integration.test.ts`

**接口：**

```ts
// src/section.ts
export function renderSkillSection(hidden: Skill[], sampleSize?: number): string;  // 默认 sample 12
export const SECTION_NAME = "skill_router";

// extensions/skill-router.ts
export default function skillRouter(pi: ExtensionAPI): void;
```

`renderSkillSection` 输出（英文，示例名按字母序）：
`<N> skills are installed but not listed here: a, b, c, … (+<M> more). Use the skill tool — skill({action:"search", query}) finds one, skill({action:"list"}) shows all, skill({action:"load", name}) returns the path to read.`
名字里的 `<`/`&` 与超长描述都要清洗。

接线逻辑（`before_agent_start`）：

```ts
pi.on("before_agent_start", async (event) => {
  const skills = event.systemPromptOptions.skills ?? [];
  const catalog = buildCatalog(skills, state.config);
  if (!state.config.enabled || catalog.degenerate) return;       // 退化为无操作
  event.systemPromptOptions.skills = catalog.listed;
  event.systemPromptOptions.sections = {
    ...(event.systemPromptOptions.sections ?? {}),
    [SECTION_NAME]: renderSkillSection(catalog.hidden),
  };
  state.catalog = catalog;
});
```

`session_start` 里读配置一次（`ctx.ui.notify` 报 `error`）、`TagCache` 实例化/清空。

- [ ] **步骤 1：编写失败的测试**

```ts
// test/integration.test.ts —— makeEvent(skills) 造 { systemPromptOptions: { skills, sections: {} } }
it("常驻层只剩白名单里的 skill", () => {
  const event = makeEvent(makeSkills(30));
  handler(event);
  expect(event.systemPromptOptions.skills.map((s) => s.name)).toEqual(DEFAULT_CONFIG.alwaysList);
});
it("section 里包含隐藏数量与 skill 工具用法", () => {
  expect(event.systemPromptOptions.sections.skill_router).toContain("skill({action:\"search\"");
});
it("degenerate 时不过滤、不加 section", () => {
  const event = makeEvent(makeSkills(3));   // 3 < listAllBelow
  handler(event);
  expect(event.systemPromptOptions.skills).toHaveLength(3);
  expect(event.systemPromptOptions.sections?.skill_router).toBeUndefined();
});
it("幂等：连续调用三次结果一致", ...);
it("热路径零文件 IO", () => {
  const spy = vi.spyOn(fs, "readFileSync");
  handler(makeEvent(makeSkills(30))); handler(makeEvent(makeSkills(30)));
  expect(spy).not.toHaveBeenCalled();
});
it("enabled=false 时一个字段都不改", ...);
// test/section.test.ts
it("超长描述被截断且不破坏结构", ...);
it("名字里的 < 与 & 被清洗", ...);
it("超过 sampleSize 时出现 (+N more)", ...);
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/integration.test.ts test/section.test.ts`
预期：FAIL，`../src/section.ts` 不存在

- [ ] **步骤 3：实现 `renderSkillSection` 与扩展入口（只含事件订阅）**

`extensions/skill-router.ts` 的 state 结构与后续任务共用：

```ts
interface RouterState { config: RouterConfig; catalog?: Catalog; tags: TagCache; loaded: Map<string, number>; configPath: string }
```

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/integration.test.ts test/section.test.ts`
预期：9 passed

- [ ] **步骤 5：Commit**

```bash
git add src/section.ts extensions/skill-router.ts test/integration.test.ts test/section.test.ts
git commit -m "feat: filter prompt skills and describe hidden set"
```

---

### 任务 7：`skill` 工具

**文件：**
- 创建：`src/tool.ts`，修改 `extensions/skill-router.ts`
- 测试：`test/tool.test.ts`

**接口：**

```ts
export const skillToolParameters: TObject;  // typebox
export function formatSearchHits(hits: SearchHit[]): string;
export function formatList(catalog: Catalog): string;
export function formatLoadResult(skill: Skill | undefined, suggestions: SearchHit[]): string;
export function executeSkillTool(state: RouterState, params: { action: "search"|"list"|"load"; query?: string; name?: string }): string;
```

`formatLoadResult` 命中时**只返回**：
`<skill name="xlsx" location="/…/xlsx/SKILL.md" baseDir="/…/xlsx" />\nRead that file with the read tool before following it.`
未命中时返回 `No skill named "x". Closest: a, b, c.`（候选来自 `searchSkills`）。
`load` 时把名字计数写进 `state.loaded`（供 `/skills stats`）。

注册（工具定义逐字）：

```ts
pi.registerTool({
  name: "skill",
  label: "Skill Router",
  description: "Find and locate installed skills that are not listed in the system prompt.",
  promptSnippet: "skill — search, list, or locate an installed skill that is not listed above",
  promptGuidelines: [
    "Call the skill tool with action \"search\" when a task might match an unlisted skill (spreadsheets, docs, PDFs, diagrams, dart/flutter helpers).",
    "Never guess a skill's contents from its name: use action \"load\" then read the returned file.",
  ],
  parameters: skillToolParameters,
  async execute(_id, params) { return executeSkillTool(state, params); },
});
```

schema：`Type.Object({ action: StringEnum(["search","list","load"]), query: Type.Optional(Type.String()), name: Type.Optional(Type.String()) })`；`StringEnum` 从 `@earendil-works/pi-ai` 导入，`Type` 从 `typebox` 导入。

- [ ] **步骤 1：编写失败的测试**

```ts
it("search 返回不超过 max 条且每条含 name 与 location", ...);
it("search 结果里描述被截断到 120 字符", ...);
it("list 按来源分组并包含全部隐藏名", ...);
it("load 命中时返回 location 且不含正文", () => {
  const out = formatLoadResult(fixtureSkill, []);
  expect(out).toContain(`location="${fixtureSkill.filePath}"`);
  expect(out).not.toContain("fn main");
  expect(out.length).toBeLessThan(400);
});
it("load 未命中时给出候选而不是抛错", () => {
  expect(formatLoadResult(undefined, hits)).toContain("No skill named");
});
it("executeSkillTool 对未知 action 返回可读错误", ...);
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/tool.test.ts`
预期：FAIL，`../src/tool.ts` 不存在

- [ ] **步骤 3：实现三个格式化函数与 `executeSkillTool`**

`search` 首次调用时才 `new TagCache()` 并传给 `searchSkills` 的 `tagsOf`（懒加载要求）；`list`/`load` 绝不读文件。

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/tool.test.ts`
预期：6 passed

- [ ] **步骤 5：在 `extensions/skill-router.ts` 中调用 `pi.registerTool(...)`**

- [ ] **步骤 6：Commit**

```bash
git add src/tool.ts extensions/skill-router.ts test/tool.test.ts
git commit -m "feat: add skill tool for search, list and load"
```

---

### 任务 8：`/skills` 命令族（聊天窗验收）

**文件：**
- 创建：`src/commands.ts`，修改 `extensions/skill-router.ts`
- 测试：`test/commands.test.ts`

**接口：**

```ts
export interface CommandDeps { state: RouterState; reloadConfig(): void; notify(text: string): void; agentDir: string }
export function handleSkillsSummary(deps: CommandDeps): string;       // 全部 skill，常用 * 标出，顶部一行统计
export function handleSkillsSearch(deps: CommandDeps, query: string): string;
export function handleSkillsStats(deps: CommandDeps): string;
export function handleSkillsReload(deps: CommandDeps): string;
export function handleSkillsInit(deps: CommandDeps): string;
```

注册四个命令：`/skills`（带参分发 `search` / `stats` / `reload` / `init`）。**`/skills` 必须列出全部 skill（含隐藏）**——这是规格里"用户仍能从聊天窗操作"的硬性验收项。

- [ ] **步骤 1：编写失败的测试**

```ts
it("/skills 列出全部 skill，常驻的带 *", () => {
  const out = handleSkillsSummary(deps);
  for (const s of allSkills) expect(out).toContain(s.name);
  expect(out).toMatch(/\* *xlsx/);   // xlsx 不在白名单 → 不加 *
  expect(out).toMatch(/\* *brainstorming/);  // 在白名单 → 加 *
});
it("/skills search 表格 命中 xlsx", () => {
  expect(handleSkillsSearch(deps, "表格")).toContain("xlsx");
});
it("/skills search 无关键词时返回用法", () => {
  expect(handleSkillsSearch(deps, "")).toContain("/skills search <query>");
});
it("/skills stats 列出 load 过的名字", ...);
it("/skills reload 之后新配置生效", ...);        // 改 fixture 配置里 alwaysList 后重算
it("/skills init 写出可被 loadConfig 解析的 JSON", ...);
it("/skills init 不覆盖已存在文件", ...);
```

- [ ] **步骤 2：运行测试验证失败**

运行：`npx vitest run test/commands.test.ts`
预期：FAIL，`../src/commands.ts` 不存在

- [ ] **步骤 3：实现五个 handler 与命令注册**

命令输出走 `ctx.ui.notify` 的分页/纯文本输出（按 1.7.0 `registerCommand` 的 API 决定用 `notify` 还是 `ui.custom`；以能完整显示 58 行为准，不允许静默截断）。

- [ ] **步骤 4：运行测试验证通过**

运行：`npx vitest run test/commands.test.ts`
预期：7 passed

- [ ] **步骤 5：Commit**

```bash
git add src/commands.ts extensions/skill-router.ts test/commands.test.ts
git commit -m "feat: add /skills commands for chat-window browsing"
```

---

### 任务 9：发布准备与真实安装验证

**文件：**
- 创建：`README.md`、`CHANGELOG.md`

README 必含：一行安装命令、默认策略（常驻 5 个的清单）、如何加白名单、`/skills` 与 `/skills search` 用法、`skill` 工具用法、如何彻底关掉（`"enabled": false`）、配置路径与环境变量。
CHANGELOG 首个版本用 `## [0.1.0]` 标题（宿主按此格式展示增量）。

- [ ] **步骤 1：跑全量测试与类型检查**

运行：`npm test && npm run typecheck`
预期：全部 passed，typecheck 无输出

- [ ] **步骤 2：写 README 与 CHANGELOG**

- [ ] **步骤 3：本地扩展路径验证**

运行：`pi -e ./`（从 `/Users/river/Projects/pi-skill-router` 启动）
预期：启动后 `/skills` 显示 58 个 skill 中约 5 个常驻、其余标注隐藏；`/skills search 表格` 第一行是 `xlsx`；新会话首条消息的系统提示里 `<available_skills>` 只剩 5 条。（用 `/skills` 的统计行与宿主的提示预览核对，不靠猜。）

- [ ] **步骤 4：本地安装验证**

```bash
pi install ./            # 项目级安装
# 新会话确认：/skills search pdf → 命中 pdf；/skill:xlsx 仍能展开（隐藏的 skill 手动指定照常工作）
pi uninstall pi-skill-router   # 清理，避免污染后续实验
```

- [ ] **步骤 5：Commit**

```bash
git add README.md CHANGELOG.md
git commit -m "docs: document install and routing behavior"
```