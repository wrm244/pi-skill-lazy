# Changelog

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