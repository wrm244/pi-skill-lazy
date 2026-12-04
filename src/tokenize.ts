/** Scripts written without spaces, so a run of them needs n-grams to be searchable. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function isCjk(char: string): boolean {
	return CJK.test(char);
}

/**
 * Split one piece of non-CJK text into lowercase words.
 *
 * `\p{L}` rather than `A-Z`, because a skill named `Übersicht` or described in Russian is a
 * skill people will search for; accents are folded afterwards so `café` meets `cafe`.
 */
/**
 * Where a run of letters and digits changes case, so `buildCliApp` splits like `build-cli-app`.
 *
 * Only ASCII case changes split. An accented or non-Latin word stays whole, which is what lets
 * `café` fold to `cafe` instead of being cut into `caf`, and digits never split, so `i18n` stays
 * one token instead of becoming `18`.
 */
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u;

function words(piece: string): string[] {
	const parts = piece.match(/[\p{L}\p{N}]+/gu) ?? [];
	const out: string[] = [];
	for (const part of parts) {
		// camelCase and PascalCase are how skills are named, so split them like hyphens.
		for (const chunk of part.split(CAMEL_BOUNDARY)) {
			const folded = chunk.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
			if (folded.length >= 2) out.push(folded);
		}
	}
	return out;
}

/**
 * Turn free text into search tokens.
 *
 * Latin words are lowercased, accent-folded and split on separators and camelCase. Runs of
 * CJK characters contribute their 2-grams, their single characters and the run itself: 2-grams
 * are what carry meaning in Chinese and Japanese, and the unigrams are what make a short
 * colloquial request such as 做个表 match a description that says 表格. Duplicates are removed
 * in first-seen order, so the token list stays small.
 */
export function tokenize(text: string): string[] {
	const tokens: string[] = [];
	const seen = new Set<string>();
	const push = (token: string) => {
		if (token.length === 0 || seen.has(token)) return;
		seen.add(token);
		tokens.push(token);
	};

	let index = 0;
	while (index < text.length) {
		const char = text[index]!;
		if (isCjk(char)) {
			let end = index;
			while (end < text.length && isCjk(text[end]!)) end++;
			const run = text.slice(index, end);
			for (let offset = 0; offset < run.length; offset++) {
				push(run[offset]!);
				if (offset + 1 < run.length) push(run.slice(offset, offset + 2));
			}
			if (run.length >= 2) push(run);
			index = end;
			continue;
		}
		let end = index;
		while (end < text.length && !isCjk(text[end]!)) end++;
		for (const word of words(text.slice(index, end))) push(word);
		index = end;
	}

	return tokens;
}

/** Whole runs of CJK characters, used for phrase-level matching. */
export function hanPhrases(text: string): string[] {
	const phrases: string[] = [];
	let index = 0;
	while (index < text.length) {
		if (!isCjk(text[index]!)) {
			index++;
			continue;
		}
		let end = index;
		while (end < text.length && isCjk(text[end]!)) end++;
		if (end - index >= 2) phrases.push(text.slice(index, end));
		index = end;
	}
	return phrases;
}
