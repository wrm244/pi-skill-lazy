# Changelog

## [0.5.3]

Documentation release after the package was listed in the Pi gallery. No behavior change.

- **Rewrite the README in both languages.** Every English block is followed by its Chinese, with the same outline in each: what it does, why, install, configuration, commands, the session banner, cost and compatibility. Corrected what the old text blurred — `alwaysHide` removes a skill entirely rather than only unhiding it, `listAllBelow` is `<=`, the inline list stops growing at 60 names, three shortest descriptions are promoted when nothing matches `alwaysList`, and alias matching is substring for CJK keys but whole-word for Latin ones. The before/after numbers now agree everywhere: 4.8K tokens to about 1.0K at 57 skills.
- **Describe the session banner.** New section on the `[skill-lazy]` line and its `/skills` hints, since it is the first thing a user sees and the old README never mentioned it.

## [0.5.2]

Answering a screenshot of the first screen: the banner did not line up with the panels around it.

- **Line the banner up with the panels above it.** The startup notice was wrapped in a `Text` with the default one-column padding, so `[skill-lazy]` started a column right of the host's own `[Extensions]`. The entry renderer now pads zero like those sections and draws the tag as a heading with the rest of the line and the indented body in dim, so the heading sits in the first column and the tips line reads as its body. A test renders the entry and checks both columns.

## [0.5.1]

Answering a review of the search path and of the code around it. The theme is: a search that rescored every installed skill on every turn was paying for the catalog, not for the question.

- **Score matches, not the catalog.** Names, tags and descriptions are indexed once per catalog; every later turn looks up which skills one query token could reach and scores only those. One warm turn (routing plus the prompt hint) on a catalog where a prompt shares a word with many skills: 2.19ms to 0.20ms at 300 skills, 14.7ms to 0.48ms at 1000, and 0.89ms to 0.13ms at 110. The first search after a reload pays the index build (about 3ms per 300 skills) instead of paying it every turn. `bench/turn.mjs` reproduces the numbers and can A/B an older revision.
- **Keep the search index and tag state honest.** Both are built for the catalog they belong to and dropped by `/skills reload`; tags are read for the first 300 skills, because past that the unindexed path had the same budget.
- **Stop stat'ing every skill on every tag lookup.** The tag cache was validated against mtime and size on each read, so a turn with 300 hidden skills made 300 `stat` calls. The host owns the skill list for a session and does not re-read `SKILL.md` per turn, so the cache is keyed by path and cleared by `/skills reload`, which is when the host's own list is refreshed.
- **Let config manage the tool when the user did not.** `/skills config enabled=false` used to leave the `skill` tool registered until the next session, and turning routing back on could not declare a tool the host had not been told about. The plugin now compares `getActiveTools()` with the config's `defaultActive` once the host is live, and only adjusts the set when the two agree — a `--tools` / `--exclude-tools` choice still wins.
- **Do not spend a hint on a tool that is not there.** The per-turn hint is skipped when the `skill` tool is inactive, so the prompt is not told to call something it cannot.

## [0.5.0]

Answering a second review of 0.4.0, then a follow-up on the plugin's own cost and on when its banner appears. The theme is: a search that returns nothing is worse than a search that returns too much — and a router that taxes every turn has to keep its own bill small.

- **Stop losing hits to the size of your install.** The floor a hit had to clear was applied to a score already discounted by how common the word is, so with 36 skills installed a word appearing in three descriptions scored 3.7 and was dropped: `fix authentication`, `authentication issue` and `how do I do authentication` all came back empty, and the spelling fallback then offered unrelated names. The floor now applies to the undiscounted score; idf still decides the order.
- **Fix accent folding on words, not just names.** `café` tokenized to `caf` and `résumé` to `esume`, so `cafe` and `café` only met when one was a substring of the other. Words are split on ASCII case boundaries only, then folded, so `café` meets `cafe` and `i18n` stays whole.
- **Tokenize alias values.** An alias value such as `"code review"` or `tl;dr` was compared as a single word, so it never fired. Values now go through the tokenizer.
- **Let hints see tags.** The per-turn hint scored without reading `SKILL.md` tags, so a skill reachable only through its tags was never hinted.
- **Stop the typo fallback from answering for short words.** `png` used to come back as `pdf`. The fallback now needs a four-letter word, allows one edit up to four letters and two beyond, refuses multi-word queries, and marks its hits as `similar spelling, not an exact match`.
- **Treat a long description substring as a real match.** `auth` found nothing in a description containing `authentication`; a substring of four or more characters now counts as strong.
- **Clamp `limit`.** A `limit` of 0, a negative number or `NaN` returns one hit instead of none or all.
- **Do less work per prompt.** Skill text is tokenized once per skill and cached, the hint only looks at the first 500 characters of the prompt, alias patterns are compiled once, and the npm version check is cached per package.
- **Deduplicate search results by name.** Two same-named skills from different sources no longer take two of the five result slots.
- **Notice tag rewrites that keep the same timestamp.** The tag cache is keyed on modification time and size.
- **Honour `~` and relative paths in `PI_SKILL_LAZY_CONFIG`.** A `~/skill-lazy.json` override used to be read as a literal `~` directory.
- **Do not advertise a tool that is not there.** With `enabled: false` the `skill` tool is no longer declared at all, and when `--tools` or `--exclude-tools` keeps it from registering the plugin stops writing a `skill_lazy` section that tells the model to call it; `/skills doctor` reports `routing: inactive (the skill tool is not active)`.
- **Recognise our own prompt edit by content.** The host hands back a copy of the array the plugin wrote, so an identity check never matched; the comparison now looks at the fields that matter, `baseDir` and `disableModelInvocation` included, and the catalog is reused when nothing changed.
- **Count near-miss loads.** A `load` that resolved through a similar name now shows up in `/skills stats`.
- **Share one `escapeRegExp` and one `truncate`** between the modules that each had a copy; truncation cuts on code points, so a description ending in an emoji is not cut in half.
- **Post the banner when the session opens.** It used to wait for the first `before_agent_start`, so a person who had typed nothing yet saw nothing. `session_start` now posts it immediately: the split is read back from the prompt the host has already built, because that event carries no `systemPromptOptions`. A session that already carries a banner — resumed, forked or reloaded — keeps the one it has, and when the prompt lists no skills the first turn still posts it from the real catalog.
- **Stop paying twice for the same instruction.** The tool's four prompt rules restated the `skill_lazy` section's search, list and load calls, and the host adds them to the rules section on every turn. They are down to the two the section cannot carry, and the section's own wording is tighter: for 36 hidden skills the plugin's per-turn cost drops from 1689 to 1220 characters (about 422 to 305 tokens). A budget test fails if it creeps back.
- **Describe the tool as it behaves.** The tool description claimed it finds skills "not listed in the system prompt", while search covers the listed ones too; it now says so, and is shorter.

## [0.4.0]

Answering a review of 0.3.0. The theme is: a skill the model never hears about is a skill it cannot ask for.

- **Fix a lost catalog.** `/skills reload` (or a moved config path) cleared the partition, and the next turn rebuilt it from the skills the host had already filtered — every hidden skill disappeared and the `skill_lazy` section was dropped until the process restarted. The plugin now remembers the array it wrote into the prompt and rebuilds from the full list whenever the host hands back something else.
- **Hint the turn instead of hoping.** When a request clearly matches a hidden skill, the plugin adds one message to that turn naming the skill and the file to read (once per skill per session). It replaces the old `input` hook, which rewrote the user's own text. Disable with `annotatePrompt: false`.
- **Stop answering with a plausible wrong skill.** A hit now has to match a name, a tag or a whole description word; filler words are dropped, single Chinese characters count for little, and anything below the floor is reported as "No skill matched" instead of a confident miss. `help me with this` and `make a powerpoint`-style noise no longer returns a skill.
- **Search Chinese, Japanese and Korean the way people type.** Colloquial prompts (`做个表`, `画个图`, `写个报告`) now find the skill, along with kana and Hangul words; Latin text is accent-folded, so `cafe` meets `café`.
- **Untangle the alias table.** `pdf` no longer expands to `docx`, `doc` no longer expands to `pdf`, `file` no longer expands to `filesystem`, and English `translate` no longer points at a Flutter localization skill. Latin alias keys only fire on a whole word, so `latest` is not `test`.
- **Never leave the prompt with no skill at all.** When nothing in `alwaysList` is installed, the three skills with the shortest descriptions stay listed; `/skills doctor` reports it as `promoted:`.
- **Keep the `skill` tool reachable** when `--tools` replaces the tool selection: it is added back to `selectedTools` if the user's list does not include it.
- **Bound the output.** `list` stops at 100 names with a pointer to `search`, `/skills` at 120; tag reading is skipped for installs over 300 skills except for the candidates that already scored.
- **Say it more concretely** in the `skill_lazy` section and the tool guidelines: which kinds of request to search for, and what to do when a search comes back empty.
- Honour a `~` in `PI_CODING_AGENT_DIR`, add `engines`, ship `LICENSE`, and fix the README (`/skills doctor`, a correct `aliases` example).

## [0.3.0]

- Add `/skills doctor`: reports the loaded plugin version, whether the config file was read, the listed/hidden split, the prompt section's size, why routing is inactive when it is, and whether npm has a newer version.
- Take the host's skill list when a command arrives before the first prompt, so the counts are real in a fresh session.

## [0.2.1]

- Tell the model, in both the `skill_lazy` section and the tool guidelines, to search and load a skill before doing work the skill covers, instead of working from memory.

## [0.2.0]

- Post a `[skill-lazy]` line in the transcript at the start of a session, so the host's `[Skills]` panel is no longer the only thing that says what is installed: it reports how many skills the prompt kept and where the rest went.
- Say `hidden by skill-lazy` in the `/skills` header.
- Reuse the partition when the same skills arrive in a fresh array, so a turn no longer re-sorts the catalog.

## [0.1.0]

First release.

- Partition the installed skill list into an always-listed set and a hidden set, and rewrite `before_agent_start`'s prompt options so only the listed set reaches `<available_skills>`.
- Describe the hidden set in one `skill_lazy` section with the tool calls needed to reach it, so the prompt cost stops growing with the number of installed skills.
- Add the `skill` tool: `search` (weighted scoring with idf, bilingual aliases, CJK 2-grams), `list` (grouped names) and `load` (returns the skill's path for the model to read).
- Read skill tags lazily from the first 4KB of each `SKILL.md` on the first search, cached by path and modification time.
- Add `/skills`, `/skills search`, `/skills stats`, `/skills reload` and `/skills init` so the same catalog is reachable from the chat window.
- Degrade to the untouched prompt when routing would hide nothing, when the setting is disabled, or when fewer than `listAllBelow` skills are installed.
- Configuration at `<agent-dir>/skill-lazy.json`, overridable with `PI_SKILL_LAZY_CONFIG`; a field with the wrong type falls back to its default with a warning.