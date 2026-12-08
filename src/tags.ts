import { closeSync, openSync, readSync } from "node:fs";
import type { Skill } from "@earendil-works/pi-coding-agent";

/** Frontmatter keys whose values are usable as search tags. */
const TAG_KEY = /^(\s*)(?:tags|keywords)\s*:\s*(.*)$/i;
/** Only the head of a skill file is ever read; frontmatter lives there. */
const HEAD_BYTES = 4096;

function frontmatterBlock(text: string): string | undefined {
	const normalized = text.replace(/^\uFEFF/, "");
	const opener = /^---\s*\r?\n/.exec(normalized);
	if (!opener) return undefined;
	const rest = normalized.slice(opener[0].length);
	const closer = /^---\s*$/m.exec(rest);
	return closer ? rest.slice(0, closer.index) : undefined;
}

function stripQuotes(value: string): string {
	return value.trim().replace(/^["']|["']$/g, "");
}

function inlineItems(value: string): string[] {
	const withoutComment = value.replace(/\s+#.*$/, "").trim();
	const bracketed = /^\[(.*)\]$/.exec(withoutComment);
	const inner = bracketed ? bracketed[1]! : withoutComment;
	return inner.split(",").map(stripQuotes);
}

/**
 * Pull `tags:` / `keywords:` values out of a skill's YAML frontmatter without a YAML parser.
 *
 * Handles `tags: [a, b]`, `tags: a`, a following `- item` block list, and the same keys
 * nested at any depth under `metadata:`. Values are lowercased and deduplicated in order.
 * A file without frontmatter yields an empty list.
 */
export function parseTagsFromFrontmatter(text: string): string[] {
	const block = frontmatterBlock(text);
	if (block === undefined) return [];

	const tags: string[] = [];
	const seen = new Set<string>();
	const push = (raw: string) => {
		const value = stripQuotes(raw.replace(/\s+#.*$/, ""));
		const lowered = value.toLowerCase();
		if (lowered.length === 0 || seen.has(lowered)) return;
		seen.add(lowered);
		tags.push(lowered);
	};

	const lines = block.split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const match = TAG_KEY.exec(lines[index]!);
		if (!match) continue;
		const indent = match[1]!.length;
		const value = match[2]!.trim();

		if (value.startsWith("[")) {
			for (const item of inlineItems(value)) push(item);
			continue;
		}
		if (value.length > 0) {
			push(value);
			continue;
		}
		// `tags:` followed by a `- item` list; YAML allows the items at the key's own indent
		// (`tags:\n- a`) as well as deeper, so anything less indented ends the block.
		for (let cursor = index + 1; cursor < lines.length; cursor++) {
			const line = lines[cursor]!;
			if (line.trim().length === 0) continue;
			const lineIndent = line.length - line.trimStart().length;
			const item = /^\s*-\s+(.*)$/.exec(line);
			if (!item || lineIndent < indent) break;
			push(item[1]!);
		}
	}

	return tags;
}

function readHead(path: string, limit: number): string {
	const handle = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(limit);
		const read = readSync(handle, buffer, 0, limit, 0);
		return buffer.subarray(0, read).toString("utf8");
	} finally {
		closeSync(handle);
	}
}

/**
 * Tags per skill file, read lazily and keyed by path.
 *
 * The host owns the skill list for a session and does not re-read SKILL.md on every turn, so a
 * path-only cache stays as fresh as the rest of the catalog. Missing or unreadable files are
 * cached as empty too: a vanished skill must not cost a stat on every turn. `/skills reload`
 * clears the cache when the host's own list is refreshed.
 */
export class TagCache {
	private entries = new Map<string, string[]>();

	get(skill: Skill): string[] {
		const cached = this.entries.get(skill.filePath);
		if (cached) return cached;

		let tags: string[] = [];
		try {
			tags = parseTagsFromFrontmatter(readHead(skill.filePath, HEAD_BYTES));
		} catch {
			// Keep the empty list: a file that vanished mid-session keeps the staleness the
			// catalog already has, without paying for a stat on every turn.
		}
		this.entries.set(skill.filePath, tags);
		return tags;
	}

	clear(): void {
		this.entries.clear();
	}
}