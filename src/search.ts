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
	/** True when the row matched through the chip shorthand, not as plain text */
	viaChip: boolean;
}

const WORDISH = /[\p{L}\p{N}]/u;

/**
 * Lowercases text one character at a time and records, for each code unit of
 * the result, where its character starts in the original. Lowercasing can
 * change length ("İ" becomes two code units), so offsets found in the folded
 * text have to be mapped back before they mark the original. Queries and
 * fields both go through it, so they always compare like with like.
 */
interface Folded {
	text: string;
	/** Original offset per folded code unit, plus the original length at the end */
	at: number[];
}

function fold(text: string): Folded {
	let out = '';
	const at: number[] = [];
	let i = 0;
	for (const ch of text) {
		// Per-character lowercasing cannot see word ends, so Greek final sigma
		// (ς) and medial sigma (σ) fold to the same letter on both sides
		const lower = ch === 'ς' ? 'σ' : ch.toLowerCase();
		out += lower;
		for (let k = 0; k < lower.length; k++) at.push(i);
		i += ch.length;
	}
	at.push(text.length);
	return { text: out, at };
}

/** Maps a span in folded text back to the original, widened to whole characters */
function unfold(folded: Folded, span: Span): Span {
	let end = span.end;
	// A span ending inside a character's expansion covers the whole character
	while (end < folded.text.length && folded.at[end] === folded.at[end - 1]) end++;
	return { start: folded.at[span.start], end: folded.at[end] };
}

/**
 * Splits a query into lowercase tokens. Tokens without a letter or digit are
 * dropped, so a punctuation-only query is the same as an empty one.
 */
export function tokenize(query: string): string[] {
	return fold(query)
		.text.split(/\s+/)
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
	const label = fold(row.label);
	const desc = fold(row.desc);
	const path = row.path.map(fold);
	const hits: FieldHits = { label: [], desc: [], path: path.map(() => []) };
	let score = 0;

	/** Records a token's hits in one field and returns its best weight there */
	const scan = (field: Folded, token: string, into: Span[], weight: { start: number; inside: number }) => {
		let best = 0;
		for (const span of occurrences(field.text, token)) {
			into.push(unfold(field, span));
			best = Math.max(best, atWordStart(field.text, span.start) ? weight.start : weight.inside);
		}
		return best;
	};

	for (const token of tokens) {
		let best = scan(label, token, hits.label, WEIGHT.label);
		path.forEach((name, i) => {
			best = Math.max(best, scan(name, token, hits.path[i], WEIGHT.path));
		});
		best = Math.max(best, scan(desc, token, hits.desc, WEIGHT.desc));
		if (best === 0) return null;
		score += best;
	}

	if (label.text === tokens.join(' ')) score += WHOLE_LABEL;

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
 * earlier tokens must match the text and the row must render a chip with that
 * label. The row then matches, with that chip selected when exactly one chip
 * carries the label; with several, none is selected and the user picks. A row
 * that matches as plain text selects no chip.
 */
export function matchRow(row: SearchRow, tokens: string[]): RowMatch | null {
	if (tokens.length === 0) return null;

	const plain = matchText(row, tokens);
	if (plain) return { score: plain.score, ...plain.hits, chip: null, viaChip: false };

	if (tokens.length < 2) return null;
	const last = tokens[tokens.length - 1];
	const chips = row.chips.map((chip, i) => ({ chip: fold(chip).text, i })).filter((c) => c.chip === last);
	if (chips.length === 0) return null;

	const rest = matchText(row, tokens.slice(0, -1));
	if (!rest) return null;
	return { score: rest.score, ...rest.hits, chip: chips.length === 1 ? chips[0].i : null, viaChip: true };
}

/**
 * Index of the best match. Rows that match as plain text come before rows that
 * match through the chip shorthand; then the highest score wins, and the
 * earliest row breaks a tie. Returns -1 when nothing matched.
 */
export function bestIndex(matches: (RowMatch | null)[]): number {
	const better = (a: RowMatch, b: RowMatch) =>
		a.viaChip !== b.viaChip ? !a.viaChip : a.score > b.score;
	let best = -1;
	matches.forEach((match, i) => {
		if (match && (best < 0 || better(match, matches[best]!))) best = i;
	});
	return best;
}
