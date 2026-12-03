# Changelog

## [0.1.0]

First release.

- Partition the installed skill list into an always-listed set and a hidden set, and rewrite `before_agent_start`'s prompt options so only the listed set reaches `<available_skills>`.
- Describe the hidden set in one `skill_router` section with the tool calls needed to reach it, so the prompt cost stops growing with the number of installed skills.
- Add the `skill` tool: `search` (weighted scoring with idf, bilingual aliases, CJK 2-grams), `list` (grouped names) and `load` (returns the skill's path for the model to read).
- Read skill tags lazily from the first 4KB of each `SKILL.md` on the first search, cached by path and modification time.
- Add `/skills`, `/skills search`, `/skills stats`, `/skills reload` and `/skills init` so the same catalog is reachable from the chat window.
- Degrade to the untouched prompt when routing would hide nothing, when the setting is disabled, or when fewer than `listAllBelow` skills are installed.
- Configuration at `<agent-dir>/skill-router.json`, overridable with `PI_SKILL_ROUTER_CONFIG`; a field with the wrong type falls back to its default with a warning.