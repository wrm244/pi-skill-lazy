# pi-skill-router 设计文档

日期：2026-12-03
状态：已批准（2026-12-03，附硬性约束：聊天窗内仍可指定与搜索 skill）
作者：River + pi

## 1. 意图与原因

pi 启动时把每个 skill 的 `name / description / location` 写进系统提示的 `<available_skills>` 段。这是渐进披露（正文按需 `read`），但**目录本身随 skill 数量线性增长**，并且一直留在每个请求的 prefix 里。

在当前机器上实测：

| 项 | 数值 |
|---|---|
| skill 总数 | 58（`~/.pi/agent/skills` 35 个软链 + `~/.agents/skills` 2 个 + superpowers-zh 21 个） |
| `<available_skills>` 段体积 | 约 19.2K 字符 ≈ 4.8K tokens |
| 单个 skill 的边际成本 | 约 80 tokens |
| 最长描述 | `xlsx` 952 字符、`docx` 837、`pptx` 740 |

两个后果：上下文成本随安装的包增长；58 条描述互相竞争注意力，实际使用中会出现"该用没用、不该用乱用"。

本插件做一个中介：**默认只列出少量"应当常驻"的 skill，其余从提示中摘除，改由一个 `skill` 工具按需检索**。目标是把这部分成本从 O(数量) 变成常数（约 1K tokens），同时保留发现能力。

## 2. 目标 / 非目标 / 反目标

**目标**
- 系统提示中的 skills 段体积与已安装 skill 数量基本无关（默认上限约 1.2K tokens）。
- 模型仍能发现并加载任意已安装 skill，包括它没见过名字的。
- **用户仍可完全从聊天窗操作 skill**（硬性验收项，谁都不许为了省 token 牺牲它）：
  - 指定：`/skill:name` 照常展开（宿主按 `getSkills()` 查找，与提示数组无关），隐藏的 skill 一样能指定。
  - 搜索：`/skills search <关键词>` 在聊天窗直接得到 top-N（不需要模型配合、不花 token），与工具 `search` 共用同一个 `search.ts` 实现。
  - 浏览：`/skills` 列出全部 skill（含隐藏的，标注来源），与工具 `list` 共用 `catalog.ts`。
- 作为 Pi package 发布（npm + git），他人安装后开箱可用，无需手工配置。
- 零外部依赖、零网络调用、纯本地检索。

**非目标**
- 不改变 skill 的加载规则、frontmatter 语义、`/skill:` 展开逻辑。
- 不做 skill 内容的远程索引、向量库或 embedding 服务。
- 不自动修改用户的 skill 文件。
- 不接管 prompt templates、themes。

**反目标（技术上可行但算失败）**
- 模型因为看不到 skill 而漏用关键流程（如验证、调试）——所以必须有常驻层。
- 每次请求产生一个新的系统提示补丁导致 prefix 缓存不断失效。
- 用户必须编辑源码才能调整配置。
- 安装后在无配置情况下行为与原生 pi 明显不同（如全部隐藏）。

## 3. 约束

- pi `>= 1.7.0`；Node `>= 22.19`。扩展以 `.ts` 由 pi 的 jiti 加载。
- 只能用 pi 提供的宿主依赖：`@earendil-works/pi-coding-agent`、`@earendil-works/pi-ai`、`typebox`（声明为 `peerDependencies: "*"`，不进 `dependencies`）。
- 运行期不得引入第三方 npm 依赖（便于审计、避免安装失败）。
- 配置目录解析：`PI_CODING_AGENT_DIR` 环境变量，缺省 `~/.pi/agent`（`--agent-dir` 会设该 env）。
- 不得假设 skill 一定来自某个固定目录；一律以 `before_agent_start` 事件里的 `skills` 数组为准。

## 4. 已确认的宿主行为（读 1.7.0 源码确认，非推测）

1. `before_agent_start` 的 `event.systemPromptOptions.skills` 是可变数组，且每一轮由 `normalizeBuildSystemPromptOptions()` 重新浅拷贝（`dist/core/system-prompt.js`），所以在 handler 里赋一个过滤后的子集只影响当轮，下一轮再赋一次即可，幂等。
2. 提示按 section 名做 diff（`diffSystemPromptSections`），首轮 `messages` 为空，直接以过滤后的 set 作为初始系统消息，**不会**先发一次全量 skills 段。
3. `buildSystemPromptSections` 在 `skills.length === 0` 时完全不产出 `skills` section；任意自定义 section 会被包进 `<name>...</name>`。
4. `/skill:name` 展开走 `resourceLoader.getSkills()`（`_expandSkillCommand`），与提示里的数组无关 → 隐藏后命令照旧。
5. `disableModelInvocation: true` 的 skill 已被原生排除出提示（`formatSkillsForPrompt` 过滤），插件必须尊重这一点。
6. 工具通过 `pi.registerTool({ name, description, promptSnippet, promptGuidelines, parameters, execute })` 注册；`promptGuidelines` 只在工具激活时追加到 `<rules>` 段，且必须显式写出工具名。

## 5. 实现方案（三选一，已选定 B）

| 方案 | 做法 | 成本 | 主要问题 |
|---|---|---|---|
| A 全隐藏 + 工具 | `skills = []` | ~150 tok | 主动型 skill（验证、调试）再也不会触发 |
| **B 分级 + 工具（选中）** | 常驻白名单 + 其余路由 | ~1K tok | 需要一份合理的默认白名单 |
| C B + 自动匹配注入 | 每轮用 `event.prompt` 预匹配注入 top-2 | ~1.1K tok | 中英跨语言命中不稳，需别名表且仍有误报 |

选 B 的理由：退化安全（模型完全不调工具时，核心流程仍在），成本已降到目标区间，且不引入每轮变动的 section（C 会带来提示抖动）。C 作为后续可选层，接口预留。

零代码对照方案（不采用）：给冷门 skill 加 `disable-model-invocation: true`。省钱但没有发现能力，且要求用户逐个改 58 个文件。

## 6. 详细设计

### 6.1 包结构

```
pi-skill-router/
├── package.json          # name: pi-skill-router, keywords: ["pi-package"], pi manifest
├── extensions/
│   └── skill-router.ts   # 入口：before_agent_start / registerTool / registerCommand
├── src/
│   ├── catalog.ts        # 目录规范化、分组、白名单判定
│   ├── search.ts         # 分词、别名展开、评分、排序（纯函数）
│   ├── aliases.ts        # 内置中英别名表
│   └── config.ts         # 读取/合并/校验用户配置
├── docs/specs/…          # 本文件
├── CHANGELOG.md
├── README.md
└── test/                 # vitest：search / catalog / config
```

`package.json`：

```json
{
  "name": "pi-skill-router",
  "version": "0.1.0",
  "keywords": ["pi-package"],
  "pi": { "extensions": ["./extensions/skill-router.ts"] },
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": "*",
    "@earendil-works/pi-ai": "*",
    "typebox": "*"
  }
}
```

### 6.2 配置

文件：`<agent-dir>/skill-router.json`（缺省 `~/.pi/agent/skill-router.json`），不存在则用默认值且不报错。也可用环境变量 `PI_SKILL_ROUTER_CONFIG` 指向其它路径（测试与实验用）。

```json
{
  "enabled": true,
  "alwaysList": ["brainstorming", "systematic-debugging", "test-driven-development",
                 "verification-before-completion", "writing-plans"],
  "alwaysListPatterns": [],
  "alwaysHide": [],
  "listAllBelow": 12,
  "maxSearchResults": 5,
  "aliases": { "单元测试": ["unit", "test"] },
  "debug": false
}
```

合并规则：用户配置与内置默认值**浅合并**，数组字段整体替换（不拼接），`aliases` 按键合并（用户键覆盖内置同名键，其它内置键保留）。

判定顺序（对每个 skill）：
1. `disableModelInvocation === true` → 原生已隐藏，插件也不在工具里暴露。
2. 命中 `alwaysHide`（名字或 glob）→ 隐藏且工具不可见（用于彻底停用）。
3. `alwaysList` 名字总数 >= skill 总数，或总数 <= `listAllBelow` → 全部列出，插件退化为无操作（不注册 section；工具仍注册，`list` 即全部）。
4. 命中 `alwaysList` / `alwaysListPatterns` → 列出。glob 只匹配 skill 的 `name`（`*` 跨字符，不支持 `pkg:` 前缀形式——`Skill` 对象里没有可靠的包名，只有 `sourceInfo.source` 的 `user`/`project`/包路径）。
5. 其余 → 隐藏，进入检索目录。

默认 `alwaysListPatterns` 为空数组：不同机器装的包不同，写死 `superpowers:*` 要么永不命中，要么一次常驻 21 个（+1.7K tokens，破坏常量成本目标）。默认只靠 `alwaysList` 里的名字，缺失时静默忽略。

`alwaysList` 中不存在的名字静默忽略（不同用户装不同包）。

### 6.3 系统提示

列出层：`event.systemPromptOptions.skills = 命中第 3/4 步的子集`。

隐藏层提示：仅当存在隐藏 skill 时，写入 `event.systemPromptOptions.sections.skill_router`：

```
<skill_router>
48 skills are installed but not listed here (dart-*, flutter-*, docx/pdf/pptx/xlsx, ego-browser, …).
Use the skill tool to reach them: search(query) by task or technology, list() to browse all names, load(name) to get a skill's SKILL.md path.
</skill_router>
```

内容只依赖隐藏集合（名字分组 + 数量），会先排序再渲染，因此同一会话内稳定；`/reload` 或装包后才变。分组规则：取自 `sourceInfo` 的包名/来源目录名，取不到则用名字前缀（`dart-`、`flutter-`）或 `other`；每组最多列 4 个代表。

工具侧：`promptSnippet: "Search, browse, or locate skills that are not listed in the prompt"`，`promptGuidelines: ["Use skill with action search when a task may need specialized instructions that are not listed in <available_skills>; use action list to browse every installed skill name; use action load to print a skill's SKILL.md path."]`

### 6.4 `skill` 工具

```ts
Type.Object({
  action: StringEnum(["search", "list", "load"] as const),
  query: Type.Optional(Type.String()),   // search 时必填
  name:  Type.Optional(Type.String()),   // load 时必填
  limit: Type.Optional(Type.Integer()),  // search，默认 maxSearchResults，上限 20
})
```

- `search` → 返回 top-N 紧凑列表，每行：`name — description（≤120 字符截断）\n  path`。无命中时返回 "no match" 加 `list` 建议。`action=search` 缺 `query` 返回用法错误（`isError: true`）。
- `list` → 按分组列出**所有**（含常驻层的）skill 名，不带描述，附总数。约 300 tokens。
- `load` → 返回**只有路径**（用户选定）：`<skill name="xlsx" location="/…/SKILL.md" baseDir="/…/xlsx" />`，并提示用 `read` 读取、相对路径按 baseDir 解析。名字不存在时返回候选（模糊匹配前 3 个）。
- 未知 `action` → 错误结果，带 schema 提示。
- 工具读的是**上一轮 `before_agent_start` 缓存的目录**（`let catalog: Skill[]`），工具首次调用前一定已经跑过 `before_agent_start`，因此不会为空；若为空则即时回退到 `ctx` 可用的信息并返回 "catalog unavailable"。

### 6.5 检索算法（`src/search.ts`，纯函数）
1. 规范化：`name`、`description`、来源分组名，全部小写。**不读 frontmatter**：`before_agent_start` 给出的 `Skill` 对象只有 `name / description / filePath / baseDir / sourceInfo / disableModelInvocation`，没有 tags。为了让别名和 tags 仍然可用，采用**懒加载**：第一次 `search` 时，对隐藏集合逐个读取 `SKILL.md` 的前 4KB，用正则只从 frontmatter 块里抽取 `tags:` / `keywords:` / `metadata.*tags` 三类的字符串数组或逗号分隔值；失败（读不到、格式怪）静默跳过。结果按 `filePath + mtimeMs` 缓存，`/reload` 后失效重读。常驻层不需要 tags，不读。
2. 查询分词：
   - ASCII：按非字母数字切分，长度 ≥ 2 保留；同时拆 camelCase 与 `-`/`_`。
   - CJK：连续汉字取 2-gram；同时整段保留为一个短语 token。
3. 别名展开：先做 CJK 最长匹配，命中别名键则把对应英文 token 追加进查询（不替换原文）；ASCII 别名（中→英、英→同义词）同样适用。内置表覆盖常见维度：测试、调试、文档、表格、演示、PDF、浏览器、截图、重构、评审、部署、性能、安全、数据库、前端、后端、设计。
4. 评分（每 token）：
   - 命中 name：×6（前缀命中 ×8）
   - 命中 tags：×3
   - 命中 description：×1（整个 token 边界命中 ×1.5）
   - 短语 token 命中 description：×2
   - 同一 skill 内重复命中按 `1 + ln(tf)` 递减
   - 再乘以 idf 权重 `log(1 + N/df)`，抑制 "test" 这类到处出现的词
5. 结果：按分数降序，同分按名字排序（保证确定性），取 `limit`。分数为 0 的结果不返回。
6. 全文兜底：若全部为 0，用名字的编辑距离（≤2）给出近似候选。

算法全部同步、纯函数，58 个 skill 的检索在微秒级，无需缓存。

### 6.6 命令

- `/skills` — 全部 skill 一览（含隐藏的），按来源分组，常驻的标 `*`；顶部一行摘要：总数 / 常驻 / 隐藏 + 配置路径。不进入模型上下文。
- `/skills search <关键词>` — 在聊天窗直接检索，输出 top-N（`name` — 描述 + `location`）；与工具 `search` 共用 `search.ts`。空关键词时提示用法。
- `/skills stats` — 本次会话 `load` 过的 skill 列表（用于调白名单）。
- `/skills reload` — 重新读配置文件（不需要 `/reload` 整个 pi）。
- `/skills init` — 若配置文件不存在，写入**严格合法的 JSON**（不支持 JSONC/注释）；说明走 `_readme` 字符串字段指向 README，未知字段一律忽略。
- 命令只读/写本地文件，不发模型请求。

### 6.7 错误处理与降级

| 场景 | 行为 |
|---|---|
| 配置文件 JSON 语法错误 | 用默认值，`ctx.ui.notify` 提示一次，`/skills` 里标红 |
| 配置文件字段类型错误 | 逐字段回退默认值，收集警告 |
| 无隐藏 skill（如只装了 5 个） | 不注册 section，其余照常 |
| `skills` 数组为空（未安装任何 skill） | 完全无操作 |
| 工具在 `before_agent_start` 前被调用 | 回退：直接读 `resourceLoader` 不可用，返回 "catalog not ready, retry after this turn" |
| `/reload` 或切换会话 | 每轮重建，无需额外钩子 |

### 6.8 性能与缓存

- 每轮只做一次数组过滤 + 可能的字符串拼接；目录变更时重建分组缓存（按 skill 名集合的哈希判断）。
- `skill_router` section 稳定 → 不会每轮追加系统消息，prefix 缓存不受影响。
- 无文件 IO 在热路径上（配置在 `session_start` 读一次 + `/skills reload` 时重读）。

### 6.9 测试

- `test/search.test.ts`：中英混合查询、别名命中、idf 抑制、确定性排序、空查询、无命中兜底。
- `test/catalog.test.ts`：白名单/黑名单/阈值/glob、`disableModelInvocation` 过滤、分组生成、退化路径（无隐藏时不产出 section）。
- `test/config.test.ts`：浅合并语义、错误 JSON、类型错误回退。
- 一个集成式测试：伪造 `systemPromptOptions`，断言过滤后 `skills` 长度与 `sections.skill_router` 内容。
- 聊天窗回归（硬性验收）：`/skills` 能列出全部 skill（含隐藏）、`/skills search 表格` 能命中 `xlsx`、隐藏的 skill 仍能通过 `/skill:xlsx` 展开——测试里直接调用命令 handler 与 `formatSkillsForPrompt` 断言。
- 运行：`vitest run`。CI 可选 GitHub Actions。

### 6.10 发布

- npm 包名 `pi-skill-router`，`keywords: ["pi-package"]` 使其出现在 pi.dev/packages 画廊。
- 发布前手工验证三条路径：`pi -e ./`（本地）、`pi install ./`（本地安装）、`pi install npm:pi-skill-router@0.1.0`。
- CHANGELOG 使用 `## [0.1.0]` 标题格式，pi 会展示增量。
- README 说明：一行安装命令、默认策略、如何调白名单、如何关掉。

## 7. 留给构建者决定

- 分词与评分函数的具体权重（上面是起点，以测试结果调优）。
- 内置别名表的词条规模（建议 60~120 条，覆盖常用技术维度即可）。
- `skill_router` section 的文案措辞（英文，面向模型）。
- 是否把 `/skills` 子命令做成 `ctx.ui.select` 交互（倾向于纯文本输出，简单）。
- 测试框架选择（倾向 vitest；若想零 devDependency 可用 `node --test` + `--experimental-strip-types`）。

## 8. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 模型不调 `skill` 工具 | 隐藏的 skill 完全不会被用到 | 常驻层兜住行为类 skill；guideline 明确点名工具；`/skills stats` 观察 |
| 中英跨语言检索漏召回 | 用户说"把这份表格转一下"找不到 xlsx | 别名表 + `list` 全量兜底 + 名字编辑距离兜底 |
| 用户配置了错误的 glob | skill 意外全部隐藏 | 每次隐藏都要求至少保留 1 个常驻（若 `alwaysList` 全不匹配则自动保留描述最短的 skill 并警告） |
| 第三方 skill 名与工具名冲突 | — | 工具名 `skill` 与 `/skill:` 命令命名空间不冲突；若宿主未来占用，改用 `skills` 并保留别名 |
| 宿主 API 变更 | 扩展失效 | 只用文档化的 `systemPromptOptions` 与 `registerTool`；失败时 try/catch 回落为"不干预" |