# Changelog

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