import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestIndex, matchRow, mergeSpans, tokenize, type SearchRow } from './search.ts';

const ENVS = ['dev', 'sit', 'uat', 'prd'];

const rows: SearchRow[] = [
	{ label: 'acme-order-reader', desc: '', path: ['swagger'], chips: ENVS },
	{ label: 'acme-order-processor', desc: '', path: ['swagger'], chips: ENVS },
	{ label: 'acme-order-publisher', desc: '', path: ['swagger'], chips: ENVS },
	{ label: 'acme-billing-service', desc: '', path: ['swagger'], chips: ENVS },
	{ label: 'order dashboard', desc: '', path: ['frontend'], chips: ENVS },
	{ label: '4242-acme-order-mono', desc: '', path: ['repo app'], chips: [] },
	{ label: '4242-acme-common-lib', desc: '', path: ['repo lib'], chips: [] },
	{ label: '4242-acme-lib-dbq', desc: '', path: ['repo lib'], chips: [] },
	{ label: 'Env Details', desc: 'Where each order service runs', path: ['confluence'], chips: [] },
	{ label: 'UAT', desc: '', path: ['argocd'], chips: [] },
	{ label: 'PROD', desc: '', path: ['argocd'], chips: [] },
];

const run = (query: string) => {
	const tokens = tokenize(query);
	const matches = rows.map((row) => matchRow(row, tokens));
	return {
		matches,
		hits: rows.filter((_, i) => matches[i]).map((row) => row.label),
		best: bestIndex(matches),
	};
};

test('tokenize lowercases, splits on whitespace, drops punctuation-only tokens', () => {
	assert.deepEqual(tokenize('  Proc   UAT '), ['proc', 'uat']);
	assert.deepEqual(tokenize('- / :'), []);
	assert.deepEqual(tokenize('kaas/res 05:'), ['kaas/res', '05:']);
});

test('an empty or punctuation-only query matches nothing', () => {
	assert.deepEqual(run('').hits, []);
	assert.deepEqual(run(' -- ').hits, []);
});

test('a token matches label, card name, or description as a substring', () => {
	assert.deepEqual(run('order').hits, [
		'acme-order-reader',
		'acme-order-processor',
		'acme-order-publisher',
		'order dashboard',
		'4242-acme-order-mono',
		'Env Details',
	]);
});

test('all tokens must match, across fields of the same row', () => {
	assert.deepEqual(run('repo lib').hits, ['4242-acme-common-lib', '4242-acme-lib-dbq']);
	assert.deepEqual(run('repo lib dbq').hits, ['4242-acme-lib-dbq']);
	assert.deepEqual(run('swagger zzz').hits, []);
});

test('a final chip label selects that chip on rows whose text matches the rest', () => {
	const { matches, hits } = run('proc uat');
	assert.deepEqual(hits, ['acme-order-processor']);
	assert.equal(matches[1]!.chip, 2);

	const swagger = run('swagger uat');
	assert.equal(swagger.hits.length, 4);
	assert.ok(swagger.matches.filter(Boolean).every((m) => m!.chip === 2));
});

test('a bare chip label is plain text and selects no chip', () => {
	const { matches, hits } = run('uat');
	assert.deepEqual(hits, ['UAT']);
	assert.equal(matches[9]!.chip, null);
});

test('chip labels compare case-insensitively and whole, not as prefixes', () => {
	assert.equal(run('proc UAT').matches[1]!.chip, 2);
	assert.deepEqual(run('proc ua').hits, []);
});

test('a chip label shared by several chips matches the row but selects none', () => {
	const row: SearchRow = { label: 'status', desc: '', path: [], chips: ['all', 'dev', 'all'] };
	const shared = matchRow(row, ['status', 'all'])!;
	assert.equal(shared.chip, null);
	assert.equal(shared.viaChip, true);
	assert.equal(matchRow(row, ['status', 'dev'])!.chip, 1);
});

test('plain-text matches rank above shorthand matches', () => {
	const shorthand: SearchRow = { label: 'status', desc: '', path: [], chips: ['uat'] };
	const plain: SearchRow = { label: 'status service', desc: '', path: ['uat'], chips: [] };
	const tokens = ['status', 'uat'];
	const matches = [matchRow(shorthand, tokens), matchRow(plain, tokens)];
	assert.ok(matches[0]!.score > matches[1]!.score);
	assert.equal(bestIndex(matches), 1);
});

test('spans mark the original text when lowercasing changes its length', () => {
	const row: SearchRow = { label: 'İstanbul', desc: '', path: [], chips: [] };
	const m = matchRow(row, tokenize('stan'))!;
	assert.equal(row.label.slice(m.label[0].start, m.label[0].end), 'stan');
	const whole = matchRow(row, tokenize('İs'))!;
	assert.equal(row.label.slice(whole.label[0].start, whole.label[0].end), 'İs');
});

test('a row that matches as plain text wins over the shorthand', () => {
	const row: SearchRow = { label: 'Proc UAT', desc: '', path: [], chips: ['dev', 'uat'] };
	assert.equal(matchRow(row, ['proc', 'uat'])!.chip, null);
});

test('a row without the named chip does not match the shorthand', () => {
	assert.deepEqual(run('mono dev').hits, []);
});

test('the best match prefers a whole label, then label word starts, then earlier rows', () => {
	assert.equal(rows[run('prod').best].label, 'PROD');
	// "order" starts a word in every label hit; the first such row wins the tie
	assert.equal(rows[run('order').best].label, 'acme-order-reader');
	assert.equal(bestIndex([null, null]), -1);
});

test('label hits outrank description and card-name hits', () => {
	const { matches } = run('order');
	assert.ok(matches[0]!.score > matches[8]!.score);
});

test('spans point at the original text and merge when they overlap', () => {
	const m = matchRow(rows[1], ['proc', 'cess'])!;
	assert.deepEqual(m.label, [{ start: 11, end: 18 }]);
	assert.equal(rows[1].label.slice(11, 18), 'process');
	assert.deepEqual(mergeSpans([{ start: 5, end: 7 }, { start: 0, end: 2 }, { start: 2, end: 3 }]), [
		{ start: 0, end: 3 },
		{ start: 5, end: 7 },
	]);
});

test('card-name spans are reported per path entry', () => {
	const m = matchRow({ label: 'x', desc: '', path: ['repo', 'lib repo'], chips: [] }, ['repo'])!;
	assert.deepEqual(m.path, [[{ start: 0, end: 4 }], [{ start: 4, end: 8 }]]);
});

test('Greek final and medial sigma match each other', () => {
	const row: SearchRow = { label: 'ΟΣ', desc: '', path: [], chips: ['ΟΣ'] };
	assert.ok(matchRow(row, tokenize('ος')));
	assert.ok(matchRow(row, tokenize('οσ')));
	const status: SearchRow = { label: 'status', desc: '', path: [], chips: ['ΟΣ'] };
	assert.equal(matchRow(status, tokenize('status ος'))!.chip, 0);
});
