import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { PanelSource, type OwnRun, type RunAnswer } from '#repo/core/internal';
import { RecordStore } from '#repo/source-domain';
import { DemoSources } from './pages.ts';
import { generateFixtures } from './fixtures.ts';
import { bringIntoView, button, visit } from './testing/app.ts';
import { STATES, statesLayer, WORKS } from './testing/run-states.ts';
import { runsWith } from './testing/runs.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [first] = set.repairs as [(typeof set.repairs)[number]];
const repairs = (count: number, unpriced: number) =>
	Array.from({ length: count }, (_, index) => ({
		...first,
		id: `n${index}`,
		title: `Repair ${index}`,
		cost: index < unpriced ? null : 20
	}));
const RECEPTION = '10';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
const row = Locator.attr('data-slot', 'run');
const rowsOf = (session: Session) =>
	session.root.all(row).map((node) => Locator.textOf(node).replace('Stopx', 'Stop '));
const status = (session: Session) =>
	session.root.all(Locator.and(Locator.tag('p'), HtmlLocator.role('status'))).map(Locator.textOf);
const press = (session: Session, name: string) =>
	Effect.andThen(session.click(button(name)), session.answered);

const openStates = Effect.fn(function* (
	source: Layer.Layer<PanelSource> = statesLayer(),
	person?: string
) {
	const session = yield* visit('http://unused', {
		url: '/',
		views: runsWith(source),
		...(person !== undefined && { person })
	});
	yield* session.answered;
	return session;
});

const following = (
	pulse: () => readonly OwnRun[],
	answer: (id: string) => Partial<RunAnswer> = () => ({})
) =>
	Layer.succeed(PanelSource, {
		pulse: () => Effect.sync(() => ({ runs: pulse(), desk: null })),
		runs: {
			start: () => Effect.void,
			cancel: () => Effect.fail({ _tag: 'Unknown' }),
			result: () => Effect.succeed(null),
			answer: (id) =>
				Effect.sync(() => ({
					resource: 'Repairs',
					action: 'Plan',
					input: {},
					stands: { _tag: 'Ended' as const, how: 'done' as const, reason: null },
					done: 0,
					leftOut: [],
					again: [],
					...answer(id)
				}))
		}
	});
const stateOf = (id: string) => STATES.find((run) => run.id === id) as OwnRun;
const working = (done: number, beside = 0): OwnRun => ({
	...stateOf('works'),
	done,
	stands: { _tag: 'Working', done, total: 1204, beside }
});

describe('an action on many records', () => {
	test('each state and each end has its own sentence, and an end by the server has no button', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openStates();
				const times = session.root
					.all(Locator.inside(row, Locator.tag('time')))
					.map(Locator.textOf);
				const texts = rowsOf(session);
				const rows = [
					...texts.slice(0, 2),
					...texts.slice(2).map((text, index) => text.replace(times[index] ?? '', ' '))
				];
				expect(rows[0]).toBe(
					'Plan 1,204 repairsStop 612 of 1,204It will go on when you leave this page.'
				);
				expect(rows[1]).toBe('Archive 38 repairsWaiting. 1 action goes first.Cancel');
				expect(rows.slice(3)).toEqual([
					'Plan 46 repairs 43 done, 3 left out.Show 3 left out',
					'Close 6 rooms for bookings 6 done.',
					'Archive 400 repairs You stopped it. 312 done, 88 left.Continue with 88',
					'Archive 5,000 repairs You stopped it. 312 done, 4,688 left.Continue with 1,000 of 4,688',
					'Plan 38 repairs You canceled it. Nothing has changed.',
					'Plan 120 repairs 117 done, 3 left out.Show 3 left out',
					'Plan 300 repairs Stopped, because you may no longer use "Plan repair". 51 are left.',
					'Plan 80 repairs Stopped, because its list or one of its filters is no longer there for you.',
					'Plan repairs Stopped, because the filter "Cost in coins" is closed to you.',
					'Plan 9,000 repairs Stopped, because it took more than 7 days. 1 is left.',
					'Print labels Stopped, because "Print labels" is no longer there. 5 are left.',
					'Plan repairs Failed. The server has the reason in its log.'
				]);
			})
		));

	test('an answer names each left-out record under its reason, and shows all of them in the list', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openStates();
				expect(rowsOf(session)[2]).toMatch(
					/43 done, 3 left out\. The 3 stay selected in the list\.Hide 3 left outIt has no offer yet\.2Hinge of the window squeaksLock of the shed sticks"Plan repair" is not possible for it now\.1Tap in the kitchen dripsTry 3 againShow in list$/
				);
				yield* session
					.expect(HtmlLocator.role('link', { name: 'Lock of the shed sticks' }))
					.toHaveAttribute('href', '/repairs/r1-23');
				yield* press(session, 'Show in list');
				yield* session
					.expect(
						Locator.text(
							'Shown: Hinge of the window squeaks, Lock of the shed sticks, Tap in the kitchen drips'
						)
					)
					.toExist();
				yield* press(session, 'Hide 3 left out');
				yield* session.expect(button('Try 3 again')).toBeAbsent();
			})
		));

	test('a removed record and a failed one say so, and a long group counts what it does not name', () =>
		run(
			Effect.gen(function* () {
				const many = {
					outcome: 'refused' as const,
					text: 'It has no offer yet.',
					rejection: null,
					count: 124,
					records: Array.from({ length: 50 }, (_, index) => ({ id: `n${index}`, title: null }))
				};
				const others = [
					{ ...many, outcome: 'failed' as const, text: null, count: 1, records: [] },
					{ ...many, outcome: 'gone' as const, text: null, count: 2, records: [] }
				];
				const session = yield* openStates(
					following(
						() => [{ ...stateOf('opens'), count: 170, done: 43 }],
						() => ({
							leftOut: [many, ...others],
							again: Array.from({ length: 125 }, (_, index) => `n${index}`)
						})
					)
				);
				expect(rowsOf(session)[0]).toMatch(
					/It has no offer yet\.124n0n1.*n49and 74 more1 failed\. The server has the reason in its log\.2 were removed or hidden meanwhile\.Try 125 againShow in list$/
				);
			})
		));

	test('a person without the right of the action reads the answer and cannot repeat it', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openStates(statesLayer(), RECEPTION);
				yield* session.expect(Locator.text('It has no offer yet.')).toExist();
				yield* session.expect(button('Show in list')).toExist();
				yield* session.expect(button('Try 3 again')).toBeAbsent();
				yield* session.expect(button('Continue with 88')).toExist();
			})
		));

	test('the wrong rows of an import are offered only to a person who may read them', () =>
		run(
			Effect.gen(function* () {
				const own: OwnRun = {
					id: 'import-a',
					resource: 'Parts',
					action: 'Import',
					began: 0,
					count: 3,
					done: 1,
					left: 0,
					leftOut: 2,
					stands: { _tag: 'Ended', how: 'done', reason: null }
				};
				const save = button('Save the 2 wrong rows');
				const openWith = (input: RunAnswer['input'], text: string | null) =>
					openStates(
						following(
							() => [own],
							() => ({
								input,
								done: 1,
								leftOut: [{ outcome: 'refused', text, rejection: null, count: 2, records: [] }]
							})
						)
					);
				const reads = yield* openWith({ file: 'parts.csv' }, 'Price: Write a number.');
				yield* reads.expect(save).toExist();
				expect(rowsOf(reads).join()).toContain('From parts.csv');
				const counts = yield* openWith(null, null);
				yield* counts.expect(save).toBeAbsent();
				expect(rowsOf(counts).join()).toContain('1 done, 2 left out');
				expect(rowsOf(counts).join()).not.toContain('From');
			})
		));

	test('the time left follows the pace, and other actions in the line are named', () =>
		run(
			Effect.gen(function* () {
				let runs = [working(572)];
				const session = yield* openStates(following(() => runs));
				expect(rowsOf(session)).toEqual([
					'Plan 1,204 repairsStop 572 of 1,204It will go on when you leave this page.'
				]);
				runs = [working(612)];
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(rowsOf(session)).toEqual([
					'Plan 1,204 repairsStop 612 of 1,204About 30 seconds leftIt will go on when you leave this page.'
				]);
				runs = [working(632, 2)];
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(rowsOf(session)[0]).toContain('632 of 1,204, in turns with 2 other actions');
				const bar = HtmlLocator.role('progressbar', { name: 'Plan 1,204 repairs' });
				yield* session.expect(bar).toHaveAttribute('aria-valuetext', '632 of 1,204');
				runs = [working(1204)];
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(rowsOf(session)).toEqual([
					'Plan 1,204 repairsStop 1,204 of 1,204It will go on when you leave this page.'
				]);
			})
		));

	test('a screen reader hears the start and the end of a run, and nothing in between', () =>
		run(
			Effect.gen(function* () {
				let runs: readonly OwnRun[] = [stateOf('partly')];
				const session = yield* openStates(following(() => runs));
				const hears = Effect.fnUntraced(function* (next: readonly OwnRun[]) {
					runs = next;
					yield* session.wait('10 minutes');
					yield* session.answered;
					return status(session);
				});
				expect(status(session)).toEqual(['']);
				const started = ['Plan 1,204 repairs: started.'];
				expect(yield* hears([working(0), stateOf('partly')])).toEqual(started);
				expect(yield* hears([working(612), stateOf('partly')])).toEqual(started);
				const ended = { ...stateOf('partly'), id: 'works', count: 1204, done: 1201 };
				expect(yield* hears([ended, stateOf('partly')])).toEqual([
					'Plan 1,204 repairs: 1,201 done, 3 left out.'
				]);
			})
		));

	test('a cancel without an answer says so and leaves the button', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openStates(following(() => [working(612)]));
				yield* session.click(button('Stop: Plan 1,204 repairs'));
				yield* session.wait('10 minutes');
				yield* session.answered;
				yield* session
					.expect(HtmlLocator.role('alert'))
					.toHaveText('The server gives no answer. Press the button again.');
				yield* session
					.expect(button('Stop: Plan 1,204 repairs'))
					.toHaveAttribute('aria-disabled', false);
			})
		));
});

const eventually = (session: Session, isTrue: () => boolean) =>
	Effect.gen(function* () {
		for (let left = 60; left > 0 && !isTrue(); left -= 1) {
			yield* Effect.sleep('100 millis');
			yield* session.wait('2 seconds');
			yield* session.answered;
		}
		expect(isTrue(), rowsOf(session).join('\n')).toBe(true);
	});

test('"Try 3 again" takes these 3 alone, with what the person typed, and once', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({ ...few, repairs: repairs(46, 3) });
			yield* demo.client.PlanRepairOnMany({
				id: 'spring',
				chosen: { search: '', filters: {} },
				due: '2027-03-01'
			});
			const session = yield* visit(demo.url, { url: '/', views: runsWith(DemoSources) });
			const spring = () => rowsOf(session).find((text) => text.startsWith('Plan 46 repairs'));
			yield* eventually(session, () => spring()?.includes('43 done, 3 left out.') ?? false);
			if (session.root.all(button('Show 3 left out')).length > 0)
				yield* press(session, 'Show 3 left out');
			expect(spring()).toMatch(/It has no offer yet\.3Repair 0Repair 1Repair 2Try 3 again/);
			yield* demo.dropReplyTo('PlanRepairOnMany');
			yield* session.click(button('Try 3 again'));
			yield* eventually(session, () =>
				rowsOf(session).some((text) => /^Plan 3 repairs.*0 done, 3 left out/.test(text))
			);
			const { runs } = yield* demo.client.PilasterPulse({ desk: null });
			expect(runs).toHaveLength(2);
			const { again, input } = yield* demo.client.PilasterRunAnswer({ id: runs[0]?.id ?? '' });
			expect({ again, input }).toEqual({ again: ['n0', 'n1', 'n2'], input: { due: '2027-03-01' } });
			yield* session.expect(button('Try 3 again')).toBeAbsent();
		})
	));

const pausedStore = () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const store = Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (store) => ({
			...store,
			runs: {
				...store.runs,
				open: (run: string, most: number) =>
					Effect.andThen(
						Effect.promise(() => promise),
						store.runs.open(run, most)
					)
			}
		}))
	).pipe(Layer.provide(RecordStore.layerMemory));
	return { store, goOn: Effect.sync(resolve) };
};

test('a run that waits is canceled without a change, and a stopped one continues with the rest', () =>
	run(
		Effect.gen(function* () {
			const { store, goOn } = pausedStore();
			const demo = yield* startDemo({ ...few, repairs: repairs(100, 0) }, store);
			const { client } = demo;
			yield* client.PlanRepairOnMany({
				id: 'long',
				chosen: { search: '', filters: {} },
				due: '2027-03-01'
			});
			const session = yield* visit(demo.url, { url: '/', views: runsWith(DemoSources) });
			const rowOf = (title: string) => rowsOf(session).find((text) => text.startsWith(title)) ?? '';
			yield* eventually(session, () => / of 100/.test(rowOf('Plan 100 repairs')));
			yield* client.ArchiveRepairOnMany({ id: 'second', chosen: { ids: ['n1', 'n2'] } });
			yield* eventually(session, () =>
				rowOf('Archive 2 repairs').includes('Waiting. 1 action goes first.')
			);
			yield* press(session, 'Cancel: Archive 2 repairs');
			yield* press(session, 'Stop: Plan 100 repairs');
			yield* goOn;
			yield* eventually(session, () =>
				rowOf('Archive 2 repairs').includes('You canceled it. Nothing has changed.')
			);
			yield* eventually(session, () => rowOf('Plan 100 repairs').includes('Continue'));
			const [, done = '', left = ''] =
				/You stopped it\. (\d+) done, (\d+) left\./.exec(rowOf('Plan 100 repairs')) ?? [];
			expect([Number(done) > 0, Number(left) > 0]).toEqual([true, true]);
			expect(Number(done) + Number(left)).toBe(100);
			yield* press(session, `Continue with ${left}`);
			yield* session.expect(Locator.text(`Again: ${left}`)).toExist();
			yield* eventually(session, () => rowOf(`Plan ${left} repairs`).includes(`${left} done.`));
		})
	));

describe('a work', () => {
	test('each state, each end and each result has its own sentence', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openStates(statesLayer({ states: WORKS }));
				for (let texts = 0; texts < 3; texts += 1)
					yield* Effect.andThen(bringIntoView(session), session.answered);
				for (let tries = 0; tries < 2; tries += 1)
					yield* Effect.andThen(session.wait('5 seconds'), session.answered);
				const times = session.root
					.all(Locator.inside(row, Locator.tag('time')))
					.map(Locator.textOf);
				const texts = rowsOf(session).map((text) => text.replace('Write parts report', ''));
				expect(texts.slice(0, 3)).toEqual([
					'Stop 612 of 1,204It will go on when you leave this page.',
					'Stop At workIt will go on when you leave this page.',
					'Waiting. 2 actions go first.Cancel'
				]);
				expect(texts.slice(3).map((text, index) => text.slice(times[index]?.length ?? 0))).toEqual([
					'parts.csv 312 kBDownload',
					'12 invoices sent.',
					expect.stringMatching(/^Shelf 1: 0 pieces\nShelf 2: 7 pieces\n[^]*Shelf 40: 273 pieces$/),
					'Done.',
					'Removed, because a record was deleted for good.',
					'You may no longer open this result.',
					'The server gives no answer.Try again',
					'You stopped it.',
					'Stopped, because the filter "Price" is closed to you.',
					'Stopped, because the filter "Stock value" is closed to you.',
					'Stopped, because you may no longer use "Write parts report".',
					'Stopped, because it took too long.',
					'Failed. It gave no sign for 10 minutes.',
					'Failed. The storage refused the file: 403 AccessDenied',
					'Failed. The server has the reason in its log.'
				]);
			})
		));
});
