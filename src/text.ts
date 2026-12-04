/** Escape the characters that mean something to a regular expression. */
export function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Collapse whitespace and cut to `max` characters, ending in an ellipsis when anything was cut.
 * Slicing is by code point, so a description ending in an emoji is not cut in half.
 */
export function truncate(text: string, max: number): string {
	const single = text.replace(/\s+/g, " ").trim();
	if (single.length <= max) return single;
	const chars = Array.from(single);
	return `${chars.slice(0, max - 1).join("")}…`;
}
