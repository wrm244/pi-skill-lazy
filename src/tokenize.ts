const HAN = /\p{Script=Han}/u;
const ASCII_WORD = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+/g;

function isHan(char: string): boolean {
	return HAN.test(char);
}

/** Split one non-CJK chunk into lowercase words, expanding camelCase and dropping short noise. */
function asciiWords(chunk: string): string[] {
	const words: string[] = [];
	for (const part of chunk.split(/[^\p{L}\p{N}]+/u)) {
		if (part.length === 0) continue;
		for (const piece of part.match(ASCII_WORD) ?? []) {
			const word = piece.toLowerCase();
			if (word.length >= 2) words.push(word);
		}
	}
	return words;
}

/**
 * Turn free text into search tokens: lowercase ASCII words (camelCase and separators split,
 * single letters dropped) plus, for every run of CJK characters, its 2-grams and the run
 * itself. All Han scripts (Chinese, Japanese kanji) are treated the same, so no dictionary
 * is needed. Duplicates are removed, first-seen order kept.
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
		if (isHan(char)) {
			let end = index;
			while (end < text.length && isHan(text[end]!)) end++;
			const run = text.slice(index, end);
			if (run.length >= 2) {
				for (let offset = 0; offset + 1 < run.length; offset++) push(run.slice(offset, offset + 2));
				push(run);
			}
			index = end;
			continue;
		}
		let end = index;
		while (end < text.length && !isHan(text[end]!)) end++;
		for (const word of asciiWords(text.slice(index, end))) push(word);
		index = end;
	}

	return tokens;
}

/** Whole runs of CJK characters, used for phrase-level matching. */
export function hanPhrases(text: string): string[] {
	const phrases: string[] = [];
	let index = 0;
	while (index < text.length) {
		if (!isHan(text[index]!)) {
			index++;
			continue;
		}
		let end = index;
		while (end < text.length && isHan(text[end]!)) end++;
		if (end - index >= 2) phrases.push(text.slice(index, end));
		index = end;
	}
	return phrases;
}