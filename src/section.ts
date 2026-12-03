import type { Skill } from "@earendil-works/pi-coding-agent";
import { byText } from "./catalog.ts";

/** Name of the extra prompt section describing the hidden skills. */
export const SECTION_NAME = "skill_router";

/** How many hidden skill names are spelled out before the rest are summarised. */
const DEFAULT_SAMPLE_SIZE = 12;

function sanitize(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Render the short section that tells the model the other skills exist and how to reach them.
 *
 * Only names are printed, alphabetically, capped at `sampleSize` with a `(+N more)` tail, so
 * the section keeps a near-constant size no matter how many skills are installed.
 */
export function renderSkillSection(hidden: Skill[], sampleSize = DEFAULT_SAMPLE_SIZE): string {
	const names = hidden.map((skill) => skill.name).sort(byText);
	const sample = names.slice(0, Math.max(0, sampleSize)).map(sanitize);
	const rest = names.length - sample.length;
	const listed = rest > 0 ? `${sample.join(", ")}, … (+${rest} more)` : sample.join(", ");

	return (
		`${names.length} skills are installed but not listed here: ${listed}. ` +
		`Use the skill tool — skill({action:"search", query:"…"}) finds one, ` +
		`skill({action:"list"}) shows all, skill({action:"load", name}) returns the path to read.`
	);
}