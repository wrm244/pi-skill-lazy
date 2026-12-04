/**
 * Whether the session already carries an entry of this custom type.
 *
 * Session entries outlive this plugin's own state: a resumed, forked or reloaded session still
 * shows the banner written when it first opened, so posting another one would only repeat it.
 */
export function hasCustomEntry(entries: readonly unknown[], customType: string): boolean {
	return entries.some((entry) => {
		if (typeof entry !== "object" || entry === null) return false;
		const candidate = entry as { type?: unknown; customType?: unknown };
		return candidate.type === "custom" && candidate.customType === customType;
	});
}
