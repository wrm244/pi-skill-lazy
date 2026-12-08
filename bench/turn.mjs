/**
 * What one turn costs the router: `applyRouting` plus the prompt hint, on a synthetic catalog.
 *
 * The catalog is deliberately unfriendly to the search index: twenty topics sharing their own
 * vocabulary, and one skill whose name matches the prompt. A prompt about one topic then reaches
 * every skill that shares a word with it, which is the expensive case, not the lucky one.
 *
 * Run it on the current tree:
 *
 *     node bench/turn.mjs 21
 *
 * and against an older revision, to see what a change bought:
 *
 *     git worktree add /tmp/skill-lazy-base v0.5.0
 *     BASELINE_ROOT=/tmp/skill-lazy-base node bench/turn.mjs 21
 *
 * Node 22 needs `node --experimental-strip-types` for the `.ts` imports; Node 24 does not.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = fileURLToPath(new URL("..", import.meta.url));
const ROOTS = { current: HERE };
if (process.env.BASELINE_ROOT) ROOTS.baseline = process.env.BASELINE_ROOT;
const FIXTURES = join(tmpdir(), "skill-lazy-bench");
const PROMPT = "Read benchmark-checklist before measuring perf";

const VOCAB = {
	spreadsheet: "xlsx formulas pivot tables conditional formatting chart ranges cells",
	"code-review": "diff patch reviewer findings hunk severity nit comment",
	debugging: "stack trace bisect regression reproduce breakpoint root cause",
	documentation: "readme markdown prose example reference heading toc",
	slides: "deck slide theme layout speaker notes transition",
	mermaid: "diagram flowchart sequence gantt graph nodes edges",
	authentication: "oauth token login session credential jwt cookie",
	database: "postgres schema migration index query transaction sqlite",
	playwright: "browser e2e selector click locator trace video",
	typescript: "types generics interface narrowing compiler strict",
	refactor: "extract rename simplify module cohesion duplication",
	perf: "benchmark latency throughput profile allocation p50 p99",
	security: "vulnerability injection sanitise secret audit cve",
	i18n: "locale translation cjk plural direction rtl",
	workflow: "pipeline steps handoff checklist release cadence",
	memory: "recall context note summary archive retain",
	git: "branch rebase merge commit worktree stash",
	deploy: "release rollout canary docker image health",
	benchmark: "throughput microbenchmark mean median variance warmup",
	checklist: "criteria items verify signoff gate review",
};
const TOPICS = Object.keys(VOCAB);

/** Fixtures are written once per count: tag reads are file reads, and that is the point. */
function fixtures(count) {
	mkdirSync(FIXTURES, { recursive: true });
	const skills = [];
	for (let index = 0; index < count; index++) {
		const topic = TOPICS[index % TOPICS.length];
		const dir = join(FIXTURES, String(index).padStart(4, "0"));
		mkdirSync(dir, { recursive: true });
		const path = join(dir, "SKILL.md");
		if (!existsSync(path)) {
			const tag = VOCAB[topic].split(" ")[0];
			writeFileSync(path, `---\ndescription: ${topic} skill ${index}\ntags: [${topic}, ${tag}]\n---\n# ${topic} skill ${index}\n`);
		}
		skills.push({
			name: index === 5 ? "benchmark-checklist" : `${topic}-skill-${String(index).padStart(4, "0")}`,
			description: `${topic} skill ${index} covering ${VOCAB[topic]}`,
			filePath: path,
			baseDir: dir,
			sourceInfo: { source: ["user", "project", "plugin"][index % 3] },
			disableModelInvocation: false,
		});
	}
	return skills;
}

async function loadSide(root) {
	const load = async (relative) => import(pathToFileURL(join(root, relative)).href);
	const { applyRouting } = await load("src/apply.ts");
	const { DEFAULT_CONFIG } = await load("src/config.ts");
	const { createState } = await load("src/state.ts");
	const { buildPromptHint } = await load("src/hint.ts");
	return {
		applyRouting,
		buildPromptHint,
		newState: (name) => createState(structuredClone(DEFAULT_CONFIG), join(tmpdir(), `skill-lazy-bench-${name}.json`)),
	};
}

/** A turn on a cold state: nothing cached, so this is what the first message of a session pays. */
function coldTurn(side, skills, label) {
	const state = side.newState(label);
	state.skills = skills;
	const started = performance.now();
	side.applyRouting(state, { skills: [...skills], sections: {} }, true);
	const hint = side.buildPromptHint(state, PROMPT);
	const elapsed = performance.now() - started;
	if (!hint) throw new Error(`${label}: a cold turn produced no hint`);
	return { state, elapsed };
}

/**
 * A turn on a warm state. The host hands over a fresh copy of its own full list — not the filtered
 * list we wrote back last turn — which is what tells the router its catalog is still current.
 */
function warmTurn(side, state) {
	const started = performance.now();
	side.applyRouting(state, { skills: [...state.skills], sections: {} }, true);
	side.buildPromptHint(state, PROMPT);
	return performance.now() - started;
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const rounds = Number(process.argv[2] ?? "15");
const sizes = (process.argv[3] ?? "110,300,1000").split(",").map(Number);
const sides = [];
for (const [label, root] of Object.entries(ROOTS)) sides.push({ label, ...(await loadSide(root)) });

const say = (line) => process.stdout.write(`${line}\n`);

for (const size of sizes) {
	const skills = fixtures(size);
	const cold = Object.fromEntries(sides.map((side) => [side.label, []]));
	const warm = Object.fromEntries(sides.map((side) => [side.label, []]));
	for (let round = 0; round < rounds; round++) {
		// Alternate the order: whichever side runs second inherits a warmer heap.
		const order = round % 2 === 0 ? sides : sides.map((_, index) => sides[sides.length - 1 - index]);
		for (const side of order) {
			const result = coldTurn(side, skills, side.label);
			cold[side.label].push(result.elapsed);
			// One discarded turn first, so the measured one is not paying JIT tiering.
			warmTurn(side, result.state);
			warm[side.label].push(warmTurn(side, result.state));
		}
	}
	for (const side of sides) {
		say(
			`${String(size).padStart(5)} skills  ${side.label.padEnd(9)}  cold ${median(cold[side.label]).toFixed(3)} ms   ` +
				`warm ${median(warm[side.label]).toFixed(4)} ms`,
		);
	}
	const baseline = sides.find((side) => side.label === "baseline");
	if (baseline) {
		for (const side of sides) {
			if (side === baseline) continue;
			say(
				`        ${`baseline -> ${side.label}`.padEnd(20)}  cold ` +
					`${(median(cold.baseline) / median(cold[side.label])).toFixed(2)}x   warm ` +
					`${(median(warm.baseline) / median(warm[side.label])).toFixed(2)}x`,
			);
		}
	}
	say("");
}