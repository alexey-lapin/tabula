/**
 * Search matching for the start page. Pure functions over plain row data, so
 * the rules can be tested without a DOM. The page script feeds it what each
 * rendered row shows and applies the result.
 */

export interface SearchRow {
	/** The link's label */
	label: string;
	/** The link's own description, empty when it has none */
	desc: string;
	/** Names of the cards that contain the row, outermost first */
	path: string[];
	/** Labels of the chips the row renders, in order */
	chips: string[];
}

/** A half-open range of matched characters in a field's original text */
export interface Span {
	start: number;
	end: number;
}

export interface RowMatch {
	score: number;
	label: Span[];
	desc: Span[];
	/** Spans per path entry, same order as `SearchRow.path` */
	path: Span[][];
	/** Index of the chip the query selects, or null when it selects none */
	chip: number | null;
}

const WORDISH = /[\p{L}\p{N}]/u;

/**
 * Splits a query into lowercase tokens. Tokens without a letter or digit are
 * dropped, so a punctuation-only query is the same as an empty one.
 */
export function tokenize(query: string): string[] {
	return query
		.toLowerCase()
		.split(/\s+/)
		.filter((token) => WORDISH.test(token));
}

/** Every occurrence of `token` in `text` (already lowercased), non-overlapping */
function occurrences(text: string, token: string): Span[] {
	const spans: Span[] = [];
	let from = 0;
	for (;;) {
		const at = text.indexOf(token, from);
		if (at < 0) return spans;
		spans.push({ start: at, end: at + token.length });
		from = at + token.length;
	}
}

/** True when the span starts the text or follows a separator */
function atWordStart(text: string, at: number): boolean {
	return at === 0 || !WORDISH.test(text[at - 1]);
}

/** Sorts spans and merges overlapping or touching ones */
export function mergeSpans(spans: Span[]): Span[] {
	const sorted = [...spans].sort((a, b) => a.start - b.start);
	const merged: Span[] = [];
	for (const span of sorted) {
		const last = merged[merged.length - 1];
		if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
		else merged.push({ ...span });
	}
	return merged;
}

// Per-token weights. A label hit beats a card-name hit, which beats a
// description hit; within a field, a hit at a word start beats one inside a word.
const WEIGHT = {
	label: { start: 60, inside: 40 },
	path: { start: 30, inside: 20 },
	desc: { start: 15, inside: 10 },
};
const WHOLE_LABEL = 100;

interface FieldHits {
	label: Span[];
	desc: Span[];
	path: Span[][];
}

/**
 * Matches every token as a contiguous substring of the row's label,
 * description, or a card name. Returns null when any token misses.
 */
function matchText(row: SearchRow, tokens: string[]): { score: number; hits: FieldHits } | null {
	const label = row.label.toLowerCase();
	const desc = row.desc.toLowerCase();
	const path = row.path.map((name) => name.toLowerCase());
	const hits: FieldHits = { label: [], desc: [], path: path.map(() => []) };
	let score = 0;

	for (const token of tokens) {
		let best = 0;
		const inLabel = occurrences(label, token);
		hits.label.push(...inLabel);
		for (const span of inLabel) {
			best = Math.max(best, atWordStart(label, span.start) ? WEIGHT.label.start : WEIGHT.label.inside);
		}
		path.forEach((name, i) => {
			const inName = occurrences(name, token);
			hits.path[i].push(...inName);
			for (const span of inName) {
				best = Math.max(best, atWordStart(name, span.start) ? WEIGHT.path.start : WEIGHT.path.inside);
			}
		});
		const inDesc = occurrences(desc, token);
		hits.desc.push(...inDesc);
		for (const span of inDesc) {
			best = Math.max(best, atWordStart(desc, span.start) ? WEIGHT.desc.start : WEIGHT.desc.inside);
		}
		if (best === 0) return null;
		score += best;
	}

	if (label === tokens.join(' ')) score += WHOLE_LABEL;

	return {
		score,
		hits: {
			label: mergeSpans(hits.label),
			desc: mergeSpans(hits.desc),
			path: hits.path.map(mergeSpans),
		},
	};
}

/**
 * Matches a row against query tokens.
 *
 * Every token must match the row's text. Failing that, in a query of two or
 * more tokens, the last token may name one of the row's chips instead: the
 * earlier tokens must match the text, and exactly one chip on the row must
 * carry that label. The row then matches with that chip selected. A row that
 * matches as plain text selects no chip.
 */
export function matchRow(row: SearchRow, tokens: string[]): RowMatch | null {
	if (tokens.length === 0) return null;

	const plain = matchText(row, tokens);
	if (plain) return { score: plain.score, ...plain.hits, chip: null };

	if (tokens.length < 2) return null;
	const last = tokens[tokens.length - 1];
	const chips = row.chips.map((chip, i) => ({ chip: chip.toLowerCase(), i })).filter((c) => c.chip === last);
	if (chips.length !== 1) return null;

	const rest = matchText(row, tokens.slice(0, -1));
	if (!rest) return null;
	return { score: rest.score, ...rest.hits, chip: chips[0].i };
}

/**
 * Index of the best match: highest score, earliest row on a tie.
 * Returns -1 when nothing matched.
 */
export function bestIndex(matches: (RowMatch | null)[]): number {
	let best = -1;
	matches.forEach((match, i) => {
		if (match && (best < 0 || match.score > matches[best]!.score)) best = i;
	});
	return best;
}
