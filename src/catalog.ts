import type { Skill } from "@earendil-works/pi-coding-agent";
import type { RouterConfig } from "./config.ts";

/** How many skills are promoted into the prompt when `alwaysList` matches nothing. */
const PROMOTE_COUNT = 3;

/** Skills that share a source, e.g. everything the user installed globally. */
export interface SkillGroup {
	source: string;
	skills: Skill[];
}

/** The routing view of every loadable skill, rebuilt when the prompt is composed. */
export interface Catalog {
	/** Every routable skill, minus the ones hidden by `disableModelInvocation` and `alwaysHide`. */
	all: Skill[];
	/** Skills that stay in the system prompt. */
	listed: Skill[];
	/** Skills reachable only through the `skill` tool, in the order the loader found them. */
	hidden: Skill[];
	/** First skill found per name, so a duplicate never shadows the original. */
	byName: Map<string, Skill>;
	/** Skills sorted by source and, inside a source, by name. */
	groups: SkillGroup[];
	/** True when everything is listed anyway, so no router section is worth printing. */
	degenerate: boolean;
	/**
	 * Set when `alwaysList` matched nothing but skills exist: a few skills were promoted into
	 * the prompt anyway, so the model is never left with zero visible skills.
	 */
	promoted?: Skill[];
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a skill name against a `*`-only glob. Every other character is literal. */
export function matchesPattern(name: string, pattern: string): boolean {
	if (pattern.length === 0) return false;
	const body = pattern.split("*").map(escapeRegExp).join(".*");
	return new RegExp(`^${body}$`, "i").test(name);
}

/** Locale-independent ordering, so the same skills always sort the same way. */
export function byText(left: string, right: string): number {
	if (left === right) return 0;
	return left < right ? -1 : 1;
}

function matchesAny(name: string, patterns: string[]): boolean {
	return patterns.some((pattern) => matchesPattern(name, pattern));
}

function groupSkills(skills: Skill[]): SkillGroup[] {
	const bySource = new Map<string, Skill[]>();
	for (const skill of skills) {
		const source = skill.sourceInfo?.source ?? "unknown";
		const bucket = bySource.get(source);
		if (bucket) bucket.push(skill);
		else bySource.set(source, [skill]);
	}
	return [...bySource.keys()]
		.sort(byText)
		.map((source) => ({ source, skills: [...bySource.get(source)!].sort((a, b) => byText(a.name, b.name)) }));
}

/**
 * Split the loaded skills into the ones the system prompt lists and the ones only the
 * `skill` tool can reach. Rules, in order: `disableModelInvocation` drops a skill
 * entirely, `alwaysHide` removes it from both sides, and a catalog that would list
 * everything anyway is reported as `degenerate` so the caller can stay out of the way.
 */
export function buildCatalog(skills: Skill[], config: RouterConfig): Catalog {
	const routable = skills.filter((skill) => !skill.disableModelInvocation && !matchesAny(skill.name, config.alwaysHide));
	const byName = new Map<string, Skill>();
	for (const skill of routable) {
		if (!byName.has(skill.name)) byName.set(skill.name, skill);
	}

	// A name in the config is written by hand, so compare it the way a person would.
	const alwaysList = new Set(config.alwaysList.map((name) => name.trim().toLowerCase()));
	const wantsListed = (skill: Skill): boolean =>
		alwaysList.has(skill.name.toLowerCase()) || matchesAny(skill.name, config.alwaysListPatterns);

	const listEverything =
		!config.enabled || routable.length === 0 || routable.length <= config.listAllBelow || routable.every(wantsListed);

	const listed = listEverything ? routable : routable.filter(wantsListed);
	let hidden = listEverything ? [] : routable.filter((skill) => !wantsListed(skill));

	// Hide everything and the model sees no skill at all, so promote a few as a floor. The
	// shortest descriptions cost the fewest tokens, and a handful beats a single arbitrary
	// pick when none of the configured names is installed.
	let promoted: Skill[] | undefined;
	if (!listEverything && listed.length === 0 && hidden.length > 0) {
		promoted = [...hidden]
			.sort((a, b) => a.description.length - b.description.length || byText(a.name, b.name))
			.slice(0, PROMOTE_COUNT);
		listed.push(...promoted);
		const promotedNames = new Set(promoted.map((skill) => skill.name));
		hidden = hidden.filter((skill) => !promotedNames.has(skill.name));
	}

	return {
		all: routable,
		listed,
		hidden,
		byName,
		groups: groupSkills(routable),
		degenerate: hidden.length === 0,
		...(promoted ? { promoted } : {}),
	};
}