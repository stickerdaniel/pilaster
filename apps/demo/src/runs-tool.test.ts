import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { PanelSource, type OwnRun, type RunSource } from '#repo/core/internal';
import { generateFixtures } from './fixtures.ts';
import { DemoSources, pagesFrom } from './pages.ts';
import { bringIntoView, button, visit } from './testing/app.ts';
import { STATES, WORKS } from './testing/run-states.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const with46 = (unpriced: number) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: Array.from({ length: 46 }, (_, index) => ({
		...first,
		id: `n${index}`,
		title: `Repair ${String(index).padStart(2, '0')}`,
		archived: false,
		cost: index < unpriced ? null : 20
	}))
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<Session['click']>[0];
const opener = HtmlLocator.role('button', { name: /^Your actions/ });
const question = HtmlLocator.role('dialog', { name: /repairs?$/ });
const panel = HtmlLocator.role('dialog', { name: 'Your actions' });
const row = Locator.attr('data-slot', 'run');
const namesOf = (session: Session, where: Locator.Locator) =>
	session.root
		.all(where)
		.map((node) => ('attrs' in node ? String(node.attrs?.['aria-label']) : ''));
const label = (session: Session) => namesOf(session, opener)[0];
const rows = (session: Session) => session.root.all(row).map(Locator.textOf);
const boxes = (options: { readonly checked?: boolean } = {}) =>
	Locator.inside(Locator.tag('tbody'), HtmlLocator.role('checkbox', options));
const ticked = (session: Session) => namesOf(session, boxes({ checked: true }));
const heard = (session: Session) =>
	session.root
		.all(Locator.and(Locator.tag('p'), HtmlLocator.role('status')))
		.map(Locator.textOf)
		.filter((text) => text.startsWith('Plan'));
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const passes = (session: Session) => Effect.andThen(session.wait('2 seconds'), session.answered);
const eventually = (session: Session, isTrue: () => boolean) =>
	Effect.gen(function* () {
		for (let left = 60; left > 0 && !isTrue(); left -= 1) {
			yield* Effect.sleep('100 millis');
			yield* passes(session);
		}
		expect(isTrue(), `${label(session)}\n${rows(session).join('\n')}`).toBe(true);
	});

const openAt = Effect.fn(function* (
	url: string,
	path: string,
	options: Parameters<typeof visit>[1] = {}
) {
	const session = yield* visit(url, { measured: true, ...options, url: path });
	yield* session.answered;
	return session;
});

const memory = Effect.map(Layer.build(KeyValueStore.layerMemory), (context) =>
	KeyValueStore.KeyValueStore.pipe(Effect.provideContext(context), Effect.runSync)
);

const boxNamed = (name: string) => HtmlLocator.role('checkbox', { name });
const planOnMany = Effect.fn(function* (session: Session, names: readonly string[] | 'all') {
	if (names === 'all') {
		yield* press(session, HtmlLocator.role('checkbox', { name: 'Select this page' }));
		yield* press(session, button('Select all 46'));
	} else for (const name of names) yield* press(session, boxNamed(`Select ${name}`));
	const count = names === 'all' ? 46 : names.length;
	yield* press(session, button(`Actions for ${count} selected repairs`));
	yield* press(session, HtmlLocator.role('menuitem', { name: `Plan ${count} repairs` }));
	yield* session.type(HtmlLocator.label('Due on'), '2027-03-01');
	yield* press(session, Locator.inside(question, button(`Plan ${count} repairs`)));
});

const stateOf = (id: string) => [...STATES, ...WORKS].find((each) => each.id === id) as OwnRun;
const working = (done: number): OwnRun => ({
	...stateOf('works'),
	done,
	stands: { _tag: 'Working', done, total: 1204, beside: 0 }
});

const following = Effect.fn(function* (
	pulse: () => readonly OwnRun[],
	{
		path = '/repairs',
		start = () => Effect.void,
		result = () => Effect.succeed(null),
		...options
	}: Parameters<typeof visit>[1] & {
		readonly path?: string;
		readonly start?: RunSource['start'];
		readonly result?: RunSource['result'];
	} = {}
) {
	const { url } = yield* startDemo(with46(3));
	const panelSource = Layer.succeed(PanelSource, {
		pulse: () => Effect.sync(() => ({ runs: pulse(), desk: null })),
		runs: {
			start,
			cancel: () => Effect.void,
			answer: () => Effect.fail({ _tag: 'Unknown' }),
			result
		}
	});
	const views = pagesFrom(Layer.merge(DemoSources, panelSource) as typeof DemoSources);
	return yield* openAt(url, path, { ...options, views });
});

describe('the button of the own actions', () => {
	test('it is there for a person with an action, and names the work, the line and what is new', () =>
		run(
			Effect.gen(function* () {
				let runs: readonly OwnRun[] = [];
				const session = yield* following(() => runs);
				yield* session.expect(opener).toBeAbsent();
				for (const [next, name] of [
					[[working(431)], 'Your actions, 431 of 1,204 done'],
					[[working(612), stateOf('waits')], 'Your actions, 612 of 1,204 done, 1 waiting'],
					[[stateOf('waits')], 'Your actions, 1 waiting'],
					[[stateOf('partly'), stateOf('gone')], 'Your actions, 6 left out'],
					[[stateOf('right')], 'Your actions, Stopped'],
					[[stateOf('failed')], 'Your actions, Failed'],
					[[stateOf('canceled')], 'Your actions'],
					[[stateOf('short')], 'Your actions, 6 rooms done']
				] as const) {
					runs = next;
					yield* session.wait('10 minutes');
					yield* session.answered;
					expect(label(session)).toBe(name);
				}
				yield* session.expect(panel).toBeAbsent();
				yield* session.follow('/rooms');
				yield* session.answered;
				expect(label(session)).toBe('Your actions');
			})
		));

	test('what a person has read is no longer new, after a reload too', () =>
		run(
			Effect.gen(function* () {
				const store = yield* memory;
				const runs = [stateOf('partly'), stateOf('right')];
				const session = yield* following(() => runs, { store });
				expect(label(session)).toBe('Your actions, 3 left out');
				yield* press(session, opener);
				expect(rows(session)).toHaveLength(2);
				yield* session.expect(Locator.inside(panel, Locator.text('Earlier'))).toBeAbsent();
				yield* press(session, Locator.inside(panel, button('Close')));
				yield* session.expect(panel).toBeAbsent();
				expect(label(session)).toBe('Your actions');
				const reloaded = yield* following(() => runs, { store });
				expect(label(reloaded)).toBe('Your actions');
				const other = yield* following(() => runs, { store, person: '10' });
				expect(label(other)).toBe('Your actions, 3 left out');
			})
		));
});

describe('a work of the project', () => {
	test('the button names a work, and its file stays new until the panel is open', () =>
		run(
			Effect.gen(function* () {
				let runs: readonly OwnRun[] = [];
				const session = yield* following(() => runs);
				for (const [next, name] of [
					['silent', 'Your actions, At work'],
					['counts', 'Your actions, 612 of 1,204 done'],
					['file', 'Your actions, File ready']
				] as const) {
					runs = [stateOf(next)];
					yield* session.wait('10 minutes');
					yield* session.answered;
					expect(label(session)).toBe(name);
				}
				yield* session.follow('/rooms');
				yield* session.answered;
				expect(label(session)).toBe('Your actions, File ready');
				yield* press(session, opener);
				yield* session.expect(Locator.inside(panel, button('Download parts.csv'))).toExist();
				yield* press(session, Locator.inside(panel, button('Close')));
				expect(label(session)).toBe('Your actions');
			})
		));

	test('"Try again" reads a result that did not arrive', () =>
		run(
			Effect.gen(function* () {
				let isAway = true;
				const session = yield* following(() => [stateOf('text')], {
					result: () =>
						Effect.suspend(() =>
							isAway
								? Effect.fail({ _tag: 'Unknown' as const })
								: Effect.succeed({ _tag: 'Text' as const, text: '12 invoices sent.' })
						)
				});
				yield* press(session, opener);
				yield* bringIntoView(session);
				yield* Effect.andThen(session.wait('10 minutes'), session.answered);
				expect(rows(session)[0]).toMatch(/The server gives no answer\.Try again$/);
				isAway = false;
				yield* press(session, Locator.inside(row, button('Try again')));
				yield* Effect.andThen(bringIntoView(session), session.answered);
				expect(rows(session)[0]).toMatch(/12 invoices sent\.$/);
			})
		));

	test('the open panel reads a text once it is in sight, and no file', () =>
		run(
			Effect.gen(function* () {
				const asked: string[] = [];
				const files = Array.from({ length: 98 }, (_, index) => ({
					...stateOf('file'),
					id: `file-${index}`
				}));
				const session = yield* following(() => [stateOf('text'), stateOf('lines'), ...files], {
					result: (id) =>
						Effect.sync(() => {
							asked.push(id);
							return { _tag: 'Text' as const, text: `The text of ${id}.` };
						})
				});
				yield* press(session, opener);
				expect(rows(session)).toHaveLength(100);
				expect(rows(session).at(-1)).toMatch(/parts\.csv 312 kBDownload$/);
				expect(asked).toEqual([]);
				yield* Effect.andThen(bringIntoView(session, 1), session.answered);
				expect(asked).toEqual(['lines']);
				expect(rows(session)[1]).toMatch(/The text of lines\.$/);
			})
		));

	test('a text leaves with the right to it or with a deleted record, while the panel is open', () =>
		run(
			Effect.gen(function* () {
				for (const [_tag, answer] of [
					['Closed', /You may no longer open this result\.$/],
					['Erased', /Removed, because a record was deleted for good\.$/]
				] as const) {
					let result: OwnRun['result'] = { _tag: 'Text' };
					const session = yield* following(() => [{ ...stateOf('text'), result }], {
						result: () => Effect.succeed({ _tag: 'Text', text: 'The salary is 4711.' })
					});
					yield* press(session, opener);
					yield* Effect.andThen(bringIntoView(session), session.answered);
					expect(rows(session)[0]).toMatch(/The salary is 4711\.$/);
					result = { _tag };
					yield* Effect.andThen(session.wait('30 seconds'), session.answered);
					expect(rows(session)[0]).toMatch(answer);
				}
			})
		));

	test('a text comes back into the open panel with the right to it', () =>
		run(
			Effect.gen(function* () {
				let result: OwnRun['result'] = { _tag: 'Text' };
				const session = yield* following(() => [{ ...stateOf('text'), result }], {
					result: () => Effect.succeed({ _tag: 'Text', text: 'The salary is 4711.' })
				});
				const readsText = Effect.gen(function* () {
					yield* Effect.andThen(bringIntoView(session), session.answered);
					expect(rows(session)[0]).toMatch(/The salary is 4711\.$/);
				});
				yield* press(session, opener);
				yield* readsText;
				result = { _tag: 'Closed' };
				yield* Effect.andThen(session.wait('30 seconds'), session.answered);
				expect(rows(session)[0]).toMatch(/You may no longer open this result\.$/);
				result = { _tag: 'Text' };
				yield* Effect.andThen(session.wait('30 seconds'), session.answered);
				yield* readsText;
			})
		));

	test('a result that closes before the panel knows says so, as a text and as a file', () =>
		run(
			Effect.gen(function* () {
				const session = yield* following(() => [stateOf('text'), stateOf('file')], {
					result: () =>
						Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'Closed', right: null } })
				});
				yield* press(session, opener);
				yield* Effect.andThen(bringIntoView(session), session.answered);
				expect(rows(session).join('\n')).toContain('You may no longer open this result.');
				yield* press(session, Locator.inside(panel, button('Download parts.csv')));
				const toasts = () =>
					session.root.all(Locator.attr('data-slot', 'toast')).map(Locator.textOf);
				for (let left = 200; left > 0 && toasts().length === 0; left -= 1)
					yield* Effect.andThen(Effect.sleep('50 millis'), session.answered);
				expect(toasts()).toEqual([
					expect.stringContaining(
						'parts.csv could not be openedYou may no longer open this result.'
					)
				]);
			})
		));

	test('the button promises no file that is gone or closed', () =>
		run(
			Effect.gen(function* () {
				for (const id of ['erased', 'shut']) {
					const session = yield* following(() => [stateOf(id)]);
					expect(label(session)).toBe('Your actions, Done');
				}
			})
		));

	test('a download without an answer locks its button and ends with a message, also in a closed panel', () =>
		run(
			Effect.gen(function* () {
				let asked = 0;
				const arrived = Promise.withResolvers<void>();
				const session = yield* following(() => [stateOf('file')], {
					result: () =>
						Effect.suspend(() => {
							asked += 1;
							arrived.resolve();
							return Effect.never;
						})
				});
				const opening = Locator.inside(panel, button('Opening parts.csv'));
				yield* press(session, opener);
				yield* session.click(Locator.inside(panel, button('Download parts.csv')));
				yield* session.expect(opening).toHaveAttribute('aria-disabled', 'true');
				expect(rows(session)[0]).toMatch(/Opening$/);
				yield* session.until(Effect.promise(() => arrived.promise));
				yield* session.click(opening);
				yield* session.play.expectIgnored();
				expect(asked).toBe(1);
				yield* session.click(Locator.inside(panel, button('Close')));
				yield* session.wait('30 seconds');
				expect(session.root.all(Locator.attr('data-slot', 'toast')).map(Locator.textOf)).toEqual([
					expect.stringContaining('parts.csv could not be openedThe server gives no answer.')
				]);
				yield* session.click(opener);
				yield* session.expect(Locator.inside(panel, button('Download parts.csv'))).toExist();
			})
		));
});

describe('an action on repairs of the list', () => {
	test('a large one opens the panel by itself, and its left-out repairs stay in sight', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(3));
				const session = yield* openAt(demo.url, '/repairs');
				yield* session.expect(opener).toBeAbsent();
				yield* planOnMany(session, 'all');
				yield* session.expect(question).toBeAbsent();
				yield* session.expect(opener).toExist();
				yield* session.wait('300 millis');
				yield* session.expect(panel).toExist();
				yield* eventually(session, () => rows(session)[0]?.includes('43 done') ?? false);
				expect(rows(session)).toHaveLength(1);
				expect(rows(session)[0]).toMatch(
					/43 done, 3 left out\. The 3 stay selected in the list\..*Repair 00Repair 01Repair 02/
				);
				expect(ticked(session)).toHaveLength(3);
				expect(heard(session)).toEqual(['Plan 46 repairs: 43 done, 3 left out.']);
			})
		));

	test('a small one changes the button alone, and opens the panel when it left repairs out', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(1));
				const session = yield* openAt(demo.url, '/repairs?sort=title.asc');
				yield* planOnMany(session, ['Repair 03', 'Repair 04']);
				expect(label(session)).toMatch(/^Your actions, (0 of 2|2 of 2|2 repairs) done$/);
				yield* eventually(session, () => label(session) === 'Your actions, 2 repairs done');
				yield* session.expect(panel).toBeAbsent();
				yield* planOnMany(session, ['Repair 00', 'Repair 05']);
				yield* eventually(session, () => session.root.all(panel).length > 0);
				expect(rows(session)[0]).toContain('1 done, 1 left out. It stays selected in the list.');
			})
		));

	test('one that ends while the person is elsewhere waits as a number in the button', () =>
		run(
			Effect.gen(function* () {
				let runs: readonly OwnRun[] = [];
				const session = yield* following(() => runs, {
					path: '/repairs?sort=title.asc',
					start: (_, { id }) => Effect.sync(() => void (runs = [{ ...working(1), id }]))
				});
				yield* planOnMany(session, ['Repair 00', 'Repair 05']);
				yield* session.follow('/rooms');
				expect(label(session)).toBe('Your actions, 1 of 1,204 done');
				runs = runs.map(({ id }) => ({ ...stateOf('partly'), id }));
				yield* eventually(session, () => label(session) === 'Your actions, 3 left out');
				yield* session.expect(panel).toBeAbsent();
				yield* session.follow('/bookings');
				yield* session.answered;
				expect(label(session)).toBe('Your actions, 3 left out');
			})
		));

	test('"Show in list" selects the left-out repairs after a reload, from another page', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(3));
				yield* demo.client.PlanRepairOnMany({
					id: 'spring',
					chosen: { search: '', filters: {} },
					due: '2027-03-01'
				});
				const session = yield* openAt(demo.url, '/rooms');
				yield* eventually(session, () => label(session) === 'Your actions, 3 left out');
				yield* press(session, opener);
				yield* session.expect(Locator.text('It has no offer yet.')).toExist();
				yield* press(session, Locator.inside(panel, button('Show in list')));
				yield* session.expect(panel).toBeAbsent();
				expect(session.history.current().url).toBe('/repairs');
				yield* session.expect(Locator.text('3 of 46 repairs selected')).toExist();
				yield* press(session, button('Actions for 3 selected repairs'));
				yield* press(session, HtmlLocator.role('menuitem', { name: 'Archive 3 repairs' }));
				yield* session
					.expect(Locator.inside(question, Locator.text('Repair 00, Repair 01, Repair 02')))
					.toExist();
				yield* session.wait('1 second');
				yield* press(session, Locator.inside(question, button('Archive 3 repairs')));
				expect(session.inputs('ArchiveRepairOnMany')).toMatchObject([
					{ chosen: { ids: ['n0', 'n1', 'n2'] } }
				]);
			})
		));

	test('"Show in list" leads from the archived repairs to the active ones it selects', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(3));
				yield* demo.client.PlanRepairOnMany({
					id: 'spring',
					chosen: { search: '', filters: {} },
					due: '2027-03-01'
				});
				const session = yield* openAt(demo.url, '/repairs?archived=true');
				yield* eventually(session, () => label(session) === 'Your actions, 3 left out');
				yield* press(session, opener);
				yield* press(session, Locator.inside(panel, button('Show in list')));
				expect(session.history.current().url).toBe('/repairs');
				yield* session.expect(Locator.text('3 of 46 repairs selected')).toExist();
			})
		));

	test('"Try again" from the panel frees the repairs that are done now from the selection', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(1));
				const session = yield* openAt(demo.url, '/repairs?sort=title.asc');
				yield* planOnMany(session, ['Repair 00', 'Repair 05']);
				yield* eventually(session, () => session.root.all(button('Try 1 again')).length > 0);
				expect(ticked(session)).toEqual(['Select Repair 00']);
				yield* demo.client.UpdateRepair({ id: 'n0', revision: 1, changes: { cost: 20 } });
				yield* press(session, button('Try 1 again'));
				yield* eventually(session, () => ticked(session).length === 0);
				expect(rows(session)[0]).toMatch(/^Plan 1 repair.*1 done\./);
			})
		));

	test('one that began and ended on another device shows in the open list', () =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo(with46(0));
				const session = yield* openAt(demo.url, '/repairs?sort=title.asc');
				for (const [id, title] of [
					['n0', 'Repair 00'],
					['n1', 'Repair 01']
				] as const) {
					const link = HtmlLocator.role('link', { name: title });
					yield* session.expect(link).toExist();
					yield* demo.client.ArchiveRepairOnMany({ id: `gone ${id}`, chosen: { ids: [id] } });
					yield* eventually(session, () => session.root.all(link).length === 0);
					expect(session.root.all(boxes()).length).toBeGreaterThan(0);
				}
				expect(label(session)).toMatch(/^Your actions/);
			})
		));
});
