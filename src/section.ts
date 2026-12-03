import type { Skill } from "@earendil-works/pi-coding-agent";
import { byText } from "./catalog.ts";

/** Name of the extra prompt section describing the hidden skills. */
export const SECTION_NAME = "skill_lazy";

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
		`If a request matches one (sheets, docs, slides, PDFs, diagrams, a language), use ` +
		`the skill tool first: skill({action:"search", query:"…"}) finds it, ` +
		`skill({action:"load", name}) returns the path to read, skill({action:"list"}) lists all.`
	);
}


/**
 * One-line banner shown in the transcript when a session starts, so the host's `[Skills]`
 * panel is not the only thing a person sees: it says how many skills the prompt kept and
 * where the rest went.
 */
export function renderStartupNotice(listed: number, hidden: number): string {
	const total = listed + hidden;
	if (hidden === 0) {
		return `[skill-lazy] all ${total} skills are listed in the prompt; nothing is routed through the skill tool.`;
	}
	const stay = listed === 1 ? "1 skill stays" : `${listed} skills stay`;
	return (
		`[skill-lazy] ${stay} in the prompt; the other ${hidden} of ${total} are behind the skill tool. ` +
		`/skills lists all, /skills search <query> finds one.`
	);
}