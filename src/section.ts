import type { Skill } from "@earendil-works/pi-coding-agent";
import { byText } from "./catalog.ts";

/** Name of the extra prompt section describing the hidden skills. */
export const SECTION_NAME = "skill_lazy";

/** How many hidden skill names are spelled out before the rest are summarised. */
const DEFAULT_SAMPLE_SIZE = 18;
/** Up to this many hidden skills every name is printed, because a name the model never sees is a name it cannot ask for. */
const INLINE_ALL_LIMIT = 60;

/** Escape the XML-ish angle brackets the prompt uses, and drop control characters. */
function sanitize(text: string): string {
	return text
		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/**
 * Render the short section that tells the model the other skills exist and how to reach them.
 *
 * Only names are printed, alphabetically, capped at `sampleSize` with a `(+N more)` tail, so
 * the section keeps a near-constant size no matter how many skills are installed.
 */
export function renderSkillSection(hidden: Skill[], sampleSize = DEFAULT_SAMPLE_SIZE): string {
	const names = hidden.map((skill) => skill.name).sort(byText);
	const inline =
		names.length <= INLINE_ALL_LIMIT ? names : spread(names, Math.max(1, sampleSize));
	const sample = inline.map(sanitize);
	const rest = names.length - sample.length;
	const listed = rest > 0 ? `${sample.join(", ")}, … (+${rest} more)` : sample.join(", ");

	return (
		`${names.length} skills are installed but not in this prompt: ${listed}. ` +
		`Before improvising on a request that names a file type, library, language, format or workflow ` +
		`(a spreadsheet, a PDF, slides, a diagram, Dart), call ` +
		`skill({action:"search", query:"<the user's own words>"}). If that finds nothing, call ` +
		`skill({action:"list"}). skill({action:"load", name}) returns the path to read.`
	);
}

/**
 * Take `count` names spread across the sorted list rather than its head, so a long catalog still
 * shows the model a variety of names instead of twelve neighbours starting with the same letter.
 */
function spread(names: string[], count: number): string[] {
	if (names.length <= count) return names;
	const step = names.length / count;
	return Array.from({ length: count }, (_, index) => names[Math.min(names.length - 1, Math.floor(index * step))]!);
}

/** The tag the banner's heading line is coloured by; also what the renderer keys on. */
export const STARTUP_TAG = "[skill-lazy]";

/**
 * The two lines under a startup heading: where nothing is routed the first one says so, and
 * the same two `/skills` hints close every banner.
 */
const STARTUP_TIPS = "  /skills lists all, /skills search <query> finds one.";

/**
 * Banner shown in the transcript when a session starts, so the host's `[Extensions]`/`[Skills]`
 * panels are not the only thing a person sees: it says how many skills the prompt kept and where
 * the rest went.
 *
 * Laid out the way those panels are — a `[tag]` heading at the left margin and a two-space
 * indented body line — so the banner reads as one of them instead of a stray paragraph.
 */
export function renderStartupNotice(listed: number, hidden: number): string {
	const total = listed + hidden;
	if (total === 0) return `${STARTUP_TAG} no skills are installed yet.`;
	const summary =
		hidden === 0
			? `all ${total} skills are listed in the prompt; nothing is routed through the skill tool.`
			: `${listed === 1 ? "1 skill stays" : `${listed} skills stay`} in the prompt; the other ${hidden} of ${total} are behind the skill tool.`;
	return `${STARTUP_TAG} ${summary}\n${STARTUP_TIPS}`;
}