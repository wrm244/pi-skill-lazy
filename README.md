# pi-skill-lazy

Keep Pi's system prompt small no matter how many skills you install: the skills you always want stay listed, everything else moves behind a searchable `skill` tool.

无论安装多少技能，都让 Pi 的系统提示词保持精简：常用的技能继续留在提示词中，其余的全部收进可搜索的 `skill` 工具。

## Why / 为什么

Pi writes the name, description and path of every installed skill into `<available_skills>` on every turn. That is fine for five skills and expensive for fifty: 57 skills cost about 4.8K tokens per request, most of it spent describing skills the current task will never touch.

Pi 会在每一轮把每个已安装技能的名称、描述和路径写进 `<available_skills>`。五个技能还好，五十个就很贵：57 个技能每轮约占 4.8K tokens，其中大部分都在描述当前任务根本用不到的技能。

This extension keeps a short always-listed set in the prompt and routes the rest through the `skill` tool. A skill's body was never in the prompt anyway — Pi always read it on demand — so routing changes *how the model finds a skill*, not how it loads one.

本插件只在提示词中保留一小份常驻技能，其余技能交给 `skill` 工具按需查找。技能正文本来就不在提示词里（Pi 一直是按需读取），所以路由改变的只是“模型如何找到技能”，而不是“如何加载技能”。

```
before   57 skills listed in <available_skills>   ~4.8K tokens every turn
after     5 listed + router section + tool        ~1.0K tokens every turn
         52 skills searchable behind skill(...)
```

That is roughly 3.8K tokens saved on every request.

每轮大约节省 3.8K tokens。

## Install / 安装

```bash
pi install npm:pi-skill-lazy
```

Try it for one session without installing:

不安装，先试用一次：

```bash
pi -e npm:pi-skill-lazy
```

Requires Pi 1.7.0 or newer and Node 22.19 or newer.

需要 Pi 1.7.0 及以上、Node 22.19 及以上。

## What the model sees / 模型看到什么

The prompt keeps the skills named in `alwaysList` (five by default) and appends one section describing where the rest went. Hidden names are printed in full up to 60; past that, 18 names spread across the sorted list plus a `(+N more)` tail, so the section stops growing at 60 skills and costs about 380 tokens there.

提示词保留 `alwaysList` 中列出的技能（默认五个），再追加一段说明其余技能的段落。隐藏技能名在 60 个以内会完整列出；超过 60 个则从排序后的列表中均匀抽取 18 个，并附上 `(+N more)`。因此这段文字在 60 个技能之后就不再增长，此时约 380 tokens。

```xml
<skill_lazy>
52 skills are installed but not in this prompt: dart-add-unit-test, dart-build-cli-app, … docx,
drawio-skill, ego-browser, … (+10 more). Before improvising on a request that names a file type,
library, language, format or workflow (a spreadsheet, a PDF, slides, a diagram, Dart), call
skill({action:"search", query:"<the user's own words>"}). If that finds nothing, call
skill({action:"list"}). skill({action:"load", name}) returns the path to read.
</skill_lazy>
```

When a request clearly matches a hidden skill, the plugin adds one line to that turn naming the skill and the file to read, once per skill per session. Set `annotatePrompt: false` to turn it off.

当请求明显匹配某个隐藏技能时，该轮会多出一行提示，指明技能名和要读取的文件；每个技能每会话只提示一次。设 `annotatePrompt: false` 可关闭。

```
skill-lazy: the installed skill "xlsx" looks relevant to this request (Create and edit Excel
workbooks, formulas and charts). Read /Users/you/.pi/agent/skills/xlsx/SKILL.md with the read
tool before starting, and follow it; if it turns out not to fit, call skill({action:"search",
query:"…"}) instead.
```

The tool itself:

工具本身的三个动作：

| Call | Result / 结果 |
|---|---|
| `skill({action:"search", query:"表格"})` | Ranked matches, best first: `- xlsx — /path/SKILL.md — Create and edit spreadsheets.`<br>按相关度排序的命中：名称、路径、简短描述。 |
| `skill({action:"list"})` | Every skill name, grouped by source (capped at 100 names).<br>按来源分组的全部技能名（最多 100 个）。 |
| `skill({action:"load", name:"xlsx"})` | `<skill name="xlsx" location="/path/SKILL.md" baseDir="…" />`<br>返回指针，由模型自行读取该文件。 |

`load` returns a pointer rather than the file body on purpose: a path costs a handful of tokens, a body can cost thousands, and Pi's own skill loading works the same way.

`load` 故意只返回指针而不是正文：路径只花几个 token，正文可能上千，而且 Pi 自己的技能加载本来就是这样工作的。

## Search / 搜索

Search is multilingual out of the box. Latin text is lowercased, accent-folded and split on separators and camelCase, so `café` meets `cafe` and `i18n` stays whole. Chinese, Japanese and Korean runs contribute single characters and 2-grams, so `做个表` reaches a description that says `表格`. A built-in alias table maps common CJK phrases and English abbreviations to related words (`表格 → spreadsheet xlsx`, `幻灯片 → slide pptx`, `调试 → debug`), and scores come from skill names, frontmatter tags and descriptions, weighted by idf.

搜索开箱即支持多语言。拉丁文字会转小写、去重音，并按分隔符和驼峰拆分，因此 `café` 能匹配 `cafe`，`i18n` 也不会被拆碎。中日韩文本按单字和 2-gram 建索引，所以 `做个表` 能命中写着 `表格` 的描述。内置别名表把常见中日韩短语和英文缩写映射到相关词（`表格 → spreadsheet xlsx`、`幻灯片 → slide pptx`、`调试 → debug`）；得分来自技能名、frontmatter 标签和描述，并按 idf 加权。

A hit must match a name, a tag or a whole description word, and filler words are dropped, so `help me with this` returns "No skill matched" instead of a plausible wrong skill. When nothing matches exactly, a spelling fallback (one edit for a four-letter word, two beyond) may return near names, explicitly labelled as similar spelling rather than an exact match.

命中必须落在技能名、标签或描述中的完整词上，填充词会被丢弃，所以 `help me with this` 会返回 “No skill matched”，而不是一个看似合理的错误技能。完全匹配不到时，拼写回退（四个字母允许一处编辑，更长允许两处）可能给出相近的名称，并明确标注为拼写相近、并非精确匹配。

Add your own terms through `aliases` in the config file; Latin keys match whole words and Han keys match substrings.

可以在配置文件的 `aliases` 中补充自己的词条；拉丁键按整词匹配，汉字键按子串匹配。

## Chat window / 聊天窗口

You do not need the model to find a skill for you:

不必等模型来找技能，你可以直接在聊天窗口操作：

| Command / 命令 | What it does / 作用 |
|---|---|
| `/skills` | Every skill, `*` marks the ones in the prompt.<br>列出全部技能，`*` 表示已在提示词中。 |
| `/skills search 表格` | Ranked matches, hidden skills included.<br>按相关度搜索，包含隐藏技能。 |
| `/skills stats` | What is listed, what is hidden, what was loaded.<br>查看列出、隐藏和已加载的技能。 |
| `/skills doctor` | Version, config, split, prompt cost, update status.<br>检查版本、配置、拆分、提示词开销与更新状态。 |
| `/skills reload` | Re-read the config file and rebuild the search index.<br>重读配置并重建搜索索引。 |
| `/skills init` | Write a starter config file (never overwrites).<br>生成初始配置文件（不会覆盖已有文件）。 |

`/skills doctor` is the first thing to run when something looks off — a missing banner, unexpected counts, or an update that went to the wrong version:

出现异常时先跑 `/skills doctor`——比如启动提示没出现、数量不对，或更新装到了旧版本：

```
/skills doctor
plugin: 0.5.2
config: /Users/you/.pi/agent/skill-lazy.json (missing, built-in defaults in use)
enabled: yes
skills: 57 installed
listed in prompt: 5
hidden behind the skill tool: 52
prompt section: 1529 chars (about 382 tokens)
routing: active
published: 0.5.2 (up to date)
```

`/skill:name` still works for hidden skills: the host resolves skill commands against the installed set, not against the prompt.

隐藏技能依然可以用 `/skill:name` 调用：宿主是拿已安装的技能集来解析斜杠命令的，与提示词无关。

Pi's own `[Skills]` panel lists everything in the agent directory, so the plugin also posts a short banner when a session opens, saying what the prompt kept:

Pi 自带的 `[Skills]` 面板会列出目录里的所有技能，因此插件还会在会话开始时输出一段简短提示，说明提示词保留了哪些技能：

```
[skill-lazy] 5 skills stay in the prompt; the other 52 of 57 are behind the skill tool.
  /skills lists all, /skills search <query> finds one.
```

It appears once per session, costs no prompt tokens, and is not repeated when a session is resumed or forked.

该提示每会话出现一次，不占用提示词 tokens；恢复或分叉会话时不会重复出现。

## Configuration / 配置

The config file is `~/.pi/agent/skill-lazy.json` (or `$PI_CODING_AGENT_DIR/skill-lazy.json`; `$PI_SKILL_LAZY_CONFIG` points anywhere). Every field is optional, and `/skills init` writes a starter file.

配置文件位于 `~/.pi/agent/skill-lazy.json`（或 `$PI_CODING_AGENT_DIR/skill-lazy.json`；`$PI_SKILL_LAZY_CONFIG` 可指向任意位置）。所有字段都是可选的，`/skills init` 会生成一份初始文件。

```json
{
  "enabled": true,
  "alwaysList": ["brainstorming", "systematic-debugging", "writing-plans"],
  "alwaysListPatterns": ["dart-*"],
  "alwaysHide": ["fluffy-*"],
  "listAllBelow": 12,
  "maxSearchResults": 5,
  "aliases": { "报表": ["report", "spreadsheet"], "図": ["diagram", "chart"] },
  "annotatePrompt": true,
  "debug": false
}
```

| Field / 字段 | Default / 默认 | Meaning / 说明 |
|---|---|---|
| `enabled` | `true` | Master switch; `false` lists every skill in the prompt and skips routing.<br>总开关；`false` 时所有技能回到提示词，路由不生效。 |
| `alwaysList` | five skills: `brainstorming`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`, `writing-plans` | Skills kept in the prompt, case-insensitive; missing names are ignored.<br>常驻提示词的技能名，大小写不敏感；未安装的名字会被忽略。 |
| `alwaysListPatterns` | `[]` | `*`-only globs over names that stay listed (`"dart-*"`), case-insensitive.<br>让一类技能保持列出的通配符（仅支持 `*`），大小写不敏感。 |
| `alwaysHide` | `[]` | Names or globs removed entirely: not in the prompt, not searchable, not loadable.<br>彻底移除的技能或通配符：不进入提示词，也搜不到、加载不了。 |
| `listAllBelow` | `12` | At or below this many installed skills, everything is listed and routing does nothing.<br>已安装技能数不超过此值时，全部列出，路由不生效。 |
| `maxSearchResults` | `5` | Default hits for `search` and `/skills search` (1–20).<br>`search` 与 `/skills search` 的默认条数（1–20）。 |
| `aliases` | `{}` | Extra query terms, merged over the built-in table; a user key overrides the same built-in key.<br>额外查询词，合并到内置表之上；同名用户键会覆盖内置键。 |
| `annotatePrompt` | `true` | Add one turn-level hint when the request clearly matches a hidden skill.<br>请求明显匹配隐藏技能时，在该轮追加一行提示。 |
| `debug` | `false` | Log the listed/hidden split and every hint to stderr.<br>把拆分结果和每次提示输出到 stderr。 |

Arrays replace the defaults wholesale; `aliases` merge key by key. A field with the wrong type keeps its default and is reported by `/skills doctor` instead of breaking the session. Skills that set `disableModelInvocation` are left out of the catalog entirely.

数组会整体替换默认值，`aliases` 则按键合并。类型错误的字段保留默认值，并由 `/skills doctor` 报告，不会让会话失败。设置了 `disableModelInvocation` 的技能完全不会进入目录。

When none of the `alwaysList` names or patterns matches, the three skills with the shortest descriptions stay in the prompt anyway, so the model never starts a session blind. `/skills doctor` reports this as `promoted:`.

当 `alwaysList` 中的名称和通配符都没有命中时，描述最短的三个技能仍会保留在提示词中，避免模型开局完全看不到技能。`/skills doctor` 会把这种情况显示为 `promoted:`。

### Picking what stays / 保留哪些技能

**Keep what must fire early.** `brainstorming`, `systematic-debugging` and `test-driven-development` shape what happens before the model knows what it is doing. A hidden skill can only be found if something searches for it, and a model that does not know it needs one will not search.

保留那些必须在模型弄清任务之前就生效的技能：`brainstorming`、`systematic-debugging`、`test-driven-development`。隐藏技能只有被搜索时才找得到，而不知道自己需要的模型不会去搜。

**Hide the bulky, task-specific ones.** Documents, PDFs, spreadsheets, diagrams, `dart-*`, `flutter-*`. Use `alwaysListPatterns` to keep a family listed and `alwaysHide` to drop what you never want at all.

隐藏体积大、场景专一的技能：文档、PDF、表格、图表、`dart-*`、`flutter-*`。用 `alwaysListPatterns` 保留一类技能，用 `alwaysHide` 彻底排除完全不想用的技能。

**Hide anything you invoke yourself.** `/skill:name` resolves against the installed set, not the prompt, so those skills never needed a prompt entry.

你自己用 `/skill:name` 调用的技能都可以隐藏——这条命令本来就不依赖提示词条目。

## Cost / 开销

Routing adds no file IO of its own: `before_agent_start` only partitions an array the host already built. Tag reading is lazy — it happens on the first search or hint that needs it — reads the first 4KB of each `SKILL.md`, caches by path, and stops at 300 skills. The first search then builds a token index over names, tags and descriptions (about 3ms for 300 skills); every later turn scores only the skills that index says can match, so a turn costs what the query reaches, not what is installed. `/skills reload` clears the index and the tag state.

路由本身不产生额外的文件 IO：`before_agent_start` 只是划分宿主已经建好的数组。标签读取是惰性的，只在首次搜索或提示需要时发生，读取每个 `SKILL.md` 的前 4KB，按路径缓存，最多处理 300 个技能。随后首次搜索会为名称、标签和描述建立 token 索引（300 个技能约 3ms）；之后每轮只对索引认为可能命中的技能打分，因此开销取决于查询触及的范围，而不是安装了多少技能。`/skills reload` 会清空索引和标签状态。

`bench/turn.mjs` measures one turn (routing plus the prompt hint) on a synthetic catalog and can A/B an older revision:

`bench/turn.mjs` 在合成目录上测量单轮开销（路由加提示），也可以和旧版本做 A/B 对比：

```bash
git worktree add /tmp/skill-lazy-base v0.5.0
BASELINE_ROOT=/tmp/skill-lazy-base node bench/turn.mjs 21 110,300,1000
```

p50 over 21 alternating rounds, one warm turn, on a catalog where the prompt shares a word with many skills (Node 24, M-series):

21 轮交替测量取 p50，单次热轮，目录中提示词与大量技能共享词汇（Node 24，M 系列芯片）：

| Skills / 技能数 | Before / 之前 | After / 之后 | Warm speedup / 热轮提速 | First turn / 首轮 |
|---|---|---|---|---|
| 110 | 0.89 ms | 0.13 ms | 6.7× | 0.80× (index build / 建索引) |
| 300 | 2.19 ms | 0.20 ms | 10.9× | 0.82× (index build / 建索引) |
| 1000 | 14.7 ms | 0.48 ms | 30.6× | 1.14× |

On a 57-skill install the router's own share is about 0.6K tokens: the hidden-skills section (1529 chars, ≈382 tokens) plus the tool definition and its two rules (≈195 tokens). With five listed skills, total prompt cost lands near 1.0K tokens, versus 4.8K before. `/skills stats` and `/skills doctor` show the live numbers.

在安装了 57 个技能的环境中，路由自身约占 0.6K tokens：隐藏技能段落（1529 字符，约 382 tokens），加上工具定义和它的两条规则（约 195 tokens）。再加上五个常驻技能，提示词总开销约 1.0K tokens，而之前是 4.8K。实时数字以 `/skills stats` 和 `/skills doctor` 为准。

## Compatibility / 兼容性

**Runtime.** Pi `1.7.0` or newer, Node `>=22.19`.

运行环境：Pi `1.7.0` 及以上，Node `>=22.19`。

**Paths.** `PI_CODING_AGENT_DIR`, `--agent-dir` and `PI_SKILL_LAZY_CONFIG` are honoured, including a leading `~`.

路径：支持 `PI_CODING_AGENT_DIR`、`--agent-dir` 和 `PI_SKILL_LAZY_CONFIG`，路径中的 `~` 会被展开。

**Dependencies.** No runtime dependencies; `typebox` and the `@earendil-works/*` packages come from the host.

依赖：无运行时依赖；`typebox` 和 `@earendil-works/*` 由宿主提供。

**Safety.** No change to `/skill:` expansion, frontmatter semantics or your skill files. Removing the plugin restores the previous prompt; the only file it writes is the config file.

安全性：不改变 `/skill:` 展开、frontmatter 语义，也不改动你的技能文件。卸载后提示词恢复原状；它唯一写入的文件是配置文件。

## License / 许可

MIT