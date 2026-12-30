import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { OwnRun, RunAnswer, RunLeftOut, RunResult } from '#repo/core/internal';
import { PanelSource } from '#repo/core/internal';

const HOUR = 3_600_000;
type Ended = Extract<OwnRun['stands'], { readonly _tag: 'Ended' }>;

const ended = (how: Ended['how'], reason: Ended['reason'] = null): Ended => ({
	_tag: 'Ended',
	how,
	reason
});
const run = (id: string, given: Partial<OwnRun>): OwnRun => ({
	id,
	resource: 'Repairs',
	action: 'Plan',
	began: 0,
	count: 0,
	done: 0,
	left: 0,
	stands: ended('done'),
	...given
});

const named = (...titles: readonly string[]) =>
	titles.map((title, index) => ({ id: `r${index}-${title.length}`, title }));
const group = (outcome: RunLeftOut['outcome'], given: Partial<RunLeftOut>): RunLeftOut => ({
	outcome,
	text: null,
	rejection: null,
	count: given.records?.length ?? 1,
	records: [],
	...given
});

export const STATES: readonly OwnRun[] = [
	run('works', {
		count: 1204,
		done: 609,
		left: 592,
		stands: { _tag: 'Working', done: 612, total: 1204, beside: 0 }
	}),
	run('waits', { action: 'Archive', count: 38, stands: { _tag: 'Waiting', before: 1 } }),
	run('opens', { began: 1, count: 46, done: 43 }),
	run('partly', { began: 2, count: 46, done: 43 }),
	run('short', { began: 3, resource: 'Rooms', action: 'Close', count: 6, done: 6 }),
	run('stopped', {
		began: 26,
		action: 'Archive',
		count: 400,
		done: 312,
		left: 88,
		stands: ended('canceled')
	}),
	run('large', {
		began: 27,
		action: 'Archive',
		count: 5000,
		done: 312,
		left: 4688,
		stands: ended('canceled')
	}),
	run('canceled', { began: 28, count: 38, stands: ended('canceled') }),
	run('gone', { began: 50, count: 120, done: 117 }),
	run('right', {
		began: 51,
		count: 300,
		done: 249,
		left: 51,
		stands: ended('stopped', { _tag: 'RightGone' })
	}),
	run('renamed', { began: 51, count: 80, stands: ended('stopped', { _tag: 'ListGone' }) }),
	run('closed', {
		began: 52,
		count: null,
		stands: ended('refused', { _tag: 'FieldUnseen', field: 'cost' })
	}),
	run('late', {
		began: 53,
		count: 9000,
		done: 8999,
		left: 1,
		stands: ended('stopped', { _tag: 'TookTooLong' })
	}),
	run('removed', {
		began: 54,
		action: 'PrintLabels',
		count: 5,
		stands: ended('stopped', { _tag: 'ActionGone' }),
		left: 5
	}),
	run('failed', { began: 55, count: null, stands: ended('failed', { _tag: 'Died' }) })
];

const work = (id: string, given: Partial<OwnRun> = {}) =>
	run(id, { resource: 'Parts', action: 'PartsReport', count: null, ...given });

export const WORKS: readonly OwnRun[] = [
	work('counts', { stands: { _tag: 'Working', done: 612, total: 1204, beside: 0 } }),
	work('silent', { stands: { _tag: 'Working', done: 0, total: 0, beside: 0 } }),
	work('next', { stands: { _tag: 'Waiting', before: 2 } }),
	work('file', { began: 1, result: { _tag: 'File', name: 'parts.csv', size: 312_000 } }),
	work('text', { began: 2, result: { _tag: 'Text' } }),
	work('lines', { began: 3, result: { _tag: 'Text' } }),
	work('empty', { began: 4 }),
	work('erased', { began: 5, result: { _tag: 'Erased' } }),
	work('shut', { began: 6, result: { _tag: 'Closed' } }),
	work('unread', { began: 7, result: { _tag: 'Text' } }),
	work('ceased', { began: 26, stands: ended('canceled') }),
	work('unseen', { began: 27, stands: ended('refused', { _tag: 'FieldUnseen', field: 'price' }) }),
	work('foreign', {
		began: 28,
		stands: ended('refused', { _tag: 'FieldUnseen', field: 'stockValue' })
	}),
	work('lost', { began: 29, stands: ended('stopped', { _tag: 'RightGone' }) }),
	work('endless', { began: 30, stands: ended('stopped', { _tag: 'TookTooLong' }) }),
	work('still', { began: 50, stands: ended('failed', { _tag: 'StoodStill' }) }),
	work('locked', {
		began: 51,
		stands: ended('failed', { _tag: 'StorageRefused', said: '403 AccessDenied' })
	}),
	work('died', { began: 52, stands: ended('failed', { _tag: 'Died' }) })
];

const RESULTS: Readonly<Record<string, RunResult>> = {
	file: {
		_tag: 'File',
		name: 'parts.csv',
		type: 'text/csv',
		size: 312_000,
		address: 'data:text/csv,Name'
	},
	text: { _tag: 'Text', text: '12 invoices sent.' },
	lines: {
		_tag: 'Text',
		text: Array.from({ length: 40 }, (_, index) => `Shelf ${index + 1}: ${index * 7} pieces`).join(
			'\n'
		)
	},
	erased: { _tag: 'Erased' }
};

const resultTo = (id: string) => {
	if (id === 'shut')
		return Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'Closed', right: 'MayOpenRooms' } });
	return id === 'unread' ? Effect.fail({ _tag: 'Unknown' }) : Effect.succeed(RESULTS[id] ?? null);
};

const NAMES = named('Hinge of the window squeaks', 'Lock of the shed sticks');
const PARTLY = [
	group('refused', { text: 'It has no offer yet.', records: NAMES }),
	group('notNow', { records: named('Tap in the kitchen drips') })
];
const LEFT_OUT: Readonly<Record<string, readonly RunLeftOut[]>> = {
	opens: PARTLY,
	partly: PARTLY,
	stopped: [group('left', { count: 88 })],
	large: [group('left', { count: 4688 })],
	gone: [group('failed', { records: named('Blind hangs askew') }), group('gone', { count: 2 })]
};
const idsOf = (leftOut: readonly RunLeftOut[]) =>
	leftOut.flatMap(({ outcome, count, records }) =>
		outcome === 'left'
			? Array.from({ length: Math.min(count, 1000) }, (_, index) => `left-${index}`)
			: records.map(({ id }) => id)
	);

const answerTo = (id: string, runs: readonly OwnRun[]): RunAnswer => {
	const { resource, action, stands, done } = runs.find((run) => run.id === id) ?? run(id, {});
	const leftOut = LEFT_OUT[id] ?? [];
	const input = { due: '2027-03-01' };
	return { resource, action, input, stands, done, leftOut, again: idsOf(leftOut) };
};

export const statesLayer = ({
	states = STATES,
	now = Date.now()
}: { readonly states?: readonly OwnRun[]; readonly now?: number } = {}) =>
	Layer.sync(PanelSource, () => {
		let runs = states.map((run) => ({ ...run, began: now - run.began * HOUR }));
		return {
			pulse: () => Effect.sync(() => ({ runs, desk: null })),
			runs: {
				start: () => Effect.void,
				result: resultTo,
				answer: (id) => Effect.sync(() => answerTo(id, runs)),
				cancel: (id) =>
					Effect.sync(() => {
						runs = runs.map((run) => (run.id === id ? { ...run, stands: ended('canceled') } : run));
					})
			}
		};
	});
