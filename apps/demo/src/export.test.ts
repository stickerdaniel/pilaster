import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { PanelSource, type PanelSources } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { bindFields } from '#repo/fields/internal';
import { pagesOf, queriesOf } from '#repo/ui';
import { entryOf, kitOf } from '#repo/ui/internal';
import { Accounts } from './accounts/Accounts.ts';
import { bookOf } from '../../../packages/ui/src/import/book.ts';
import { takesOf } from '../../../packages/ui/src/import/takes.ts';
import { CurrentPerson, holds } from './acting.ts';
import { Bookings } from './bookings/Bookings.ts';
import { Checklists } from './checklists/Checklists.ts';
import { personWith } from './ChoosePerson.ts';
import { DemoApi } from './demo.ts';
import { Firms } from './firms/Firms.ts';
import { Quotes } from './firms/Quotes.ts';
import { generateFixtures } from './fixtures.ts';
import { Locations } from './locations/Locations.ts';
import { DemoSources, pagesFrom } from './pages.ts';
import { Parts } from './parts/Parts.ts';
import { Repairs } from './repairs/Repairs.ts';
import { Rooms } from './rooms/Rooms.ts';
import { endingFor, visit } from './testing/app.ts';
import { linesSaved, savedFiles } from './testing/saved.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const RECEPTION = '10';
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const dayOf = (index: number) => `2027-0${1 + (index % 9)}-1${index % 7}`;
const many = (count: number) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: Array.from({ length: count }, (_, index) => ({
		...first,
		id: `r${String(index).padStart(5, '0')}`,
		title: `Repair ${index}`,
		due: index % 50 === 0 ? null : dayOf(index),
		cost: index % 100,
		internal: index % 10 === 0,
		archived: false,
		revision: 1
	}))
});
const TWO_PAGES = 1500;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
const saved = savedFiles();
const linesOf = linesSaved(saved);

const named = (name: string | RegExp) => HtmlLocator.role('button', { name });
const EXPORT = named(/^Export( [\d,]+)? repairs?$/);
const opener = named(/^Your actions/);
const row = Locator.attr('data-slot', 'export');
const label = (session: Session) => {
	const [node] = session.root.all(opener);
	return node && 'attrs' in node ? node.attrs?.['aria-label'] : undefined;
};
const told = (session: Session) => session.root.all(row).map(Locator.textOf).join();
const openAt = Effect.fn(function* (
	url: string,
	path: string,
	options: Parameters<typeof visit>[1] = {}
) {
	const session = yield* visit(url, { measured: true, ...options, url: path });
	yield* session.answered;
	return session;
});
const exportIn = Effect.fn(function* (session: Session) {
	yield* session.click(EXPORT);
	const passes = Effect.andThen(session.wait('1 second'), session.answered);
	yield* session.until(
		Effect.repeat(passes, {
			until: () => /File saved|Export stopped/.test(label(session) ?? '')
		}).pipe(Effect.asVoid, Effect.orDie)
	);
});
const between = Effect.fn(function* <A, E>(
	session: Session,
	change: Effect.Effect<A, E>,
	pressed = EXPORT
) {
	const page = yield* session.delayNext('RepairExport');
	yield* session.click(pressed);
	yield* session.until(page.caught);
	yield* session.settled;
	yield* change;
	yield* page.release;
	yield* session.answered;
});
const titlesIn = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')))
		.map(Locator.textOf);

test('the file has the rows, the columns and the order of the list', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(60));
			const session = yield* openAt(url, '/repairs?search=Repair+1&internal=false&sort=cost.desc');
			yield* session.click(named('Columns'));
			yield* session.answered;
			for (const name of ['Room', 'Trades', 'Parts'])
				yield* session.click(HtmlLocator.role('checkbox', { name }));
			yield* session.answered;
			const shown = titlesIn(session);
			yield* exportIn(session);
			const [head, ...lines] = yield* linesOf;
			expect(head).toEqual(['Title', 'Due on', 'Cost in coins']);
			expect(lines.map(([title]) => title)).toEqual(shown);
			expect(lines[0]).toEqual(['Repair 51', '2027-07-12', '51']);
			expect(saved[0]?.name).toMatch(/^repairs-\d{4}-\d\d-\d\d\.csv$/);
			expect(told(session)).toContain(`The file with ${shown.length} rows is saved.`);
		})
	));

test('a lens and the archive export their own rows with their own columns', () =>
	run(
		Effect.gen(function* () {
			const archived = { archived: true, archivedAt: Date.UTC(2027, 0, 2, 9) };
			const { repairs, ...others } = many(4);
			const { url } = yield* startDemo({
				...others,
				repairs: repairs.map((repair, index) => ({
					...repair,
					...(index === 1 ? archived : { due: index === 2 ? '2020-01-01' : '2999-01-01' })
				}))
			});
			const headsAndTitles = Effect.fn(function* (path: string) {
				saved.length = 0;
				const session = yield* openAt(url, path);
				yield* exportIn(session);
				const [head = [], ...lines] = yield* linesOf;
				return { name: saved[0]?.name.replace(/-\d.*/, ''), head, lines };
			});
			expect(yield* headsAndTitles('/overdue')).toMatchObject({
				name: 'overdue',
				head: ['Title', 'Due on', 'Room', 'Cost in coins'],
				lines: [['Repair 2', '2020-01-01', expect.any(String), '2']]
			});
			const { head, lines } = yield* headsAndTitles('/repairs?archived=true');
			expect(head.slice(0, 4)).toEqual(['Title', 'Archived at', 'Archived by', 'Room']);
			expect(lines.map((cells) => cells[0])).toEqual(['Repair 1']);
			expect(lines[0]?.[2]).toBe(nameOf('1'));
		})
	));

test('the list of repairs on the page of a room exports the repairs of this room', () =>
	run(
		Effect.gen(function* () {
			const { repairs, ...others } = many(6);
			const [here, there] = set.rooms.map(({ id }) => id) as [string, string];
			const { url } = yield* startDemo({
				...others,
				repairs: repairs.map((repair, at) => ({ ...repair, roomId: at < 4 ? here : there }))
			});
			const session = yield* openAt(url, `/rooms/${here}`);
			yield* exportIn(session);
			const [head, ...lines] = yield* linesOf;
			expect(head).not.toContain('Room');
			expect(lines.map(([title]) => title).toSorted()).toEqual(
				[0, 1, 2, 3].map((at) => `Repair ${at}`)
			);
		})
	));

test('a change between two pages keeps each row once, and the lines follow the order', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(many(TWO_PAGES));
			const session = yield* openAt(url, '/repairs?sort=cost.desc');
			const values = Struct.omit(first, ['id', 'revision', 'archived']);
			yield* between(
				session,
				Effect.gen(function* () {
					yield* client.UpdateRepair({ id: 'r00001', revision: 1, changes: { cost: 5000 } });
					yield* client.UpdateRepair({ id: 'r01400', revision: 1, changes: { cost: 6000 } });
					yield* client.CreateRepair({ ...values, id: 'r00500x', title: 'Behind', cost: 7 });
					const added = yield* client.CreateRepair({
						...values,
						id: 'r01400x',
						title: 'Ahead',
						cost: 7
					});
					const gone = yield* client.ArchiveRepair({ id: 'r01401' });
					yield* client.RepairCount(
						{ search: '', filters: {} },
						{ atLeast: [...added.commits, ...gone.commits] }
					);
				})
			);
			const [, ...lines] = yield* linesOf;
			const titles = lines.map(([title]) => title);
			const stayed = many(TWO_PAGES).repairs.flatMap(({ id, title }) =>
				id === 'r01401' ? [] : [title]
			);
			expect(titles.toSorted()).toEqual([...stayed, 'Ahead'].toSorted());
			const costs = lines.map((cells) => Number(cells[3]));
			expect(costs).toEqual(costs.toSorted((a, b) => b - a));
			expect(titles[0]).toBe('Repair 1400');
		})
	));

test('a person who may not export has no button, and the server refuses the page', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(many(60));
			const session = yield* openAt(url, '/repairs', { person: RECEPTION });
			yield* session.expect(EXPORT).toBeAbsent();
			const reception = yield* clientOf(RECEPTION);
			const refused = yield* Effect.flip(
				reception.RepairExport({
					search: '',
					filters: {},
					sort: { by: 'due', descending: false },
					fields: ['title'],
					after: null
				})
			);
			expect(refused).toMatchObject({ _tag: 'NotAllowed' });
		})
	));

test('a list whose resource declares no export has no button, and its Api serves none', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(3));
			for (const path of ['/rooms', '/bookings']) {
				const session = yield* openAt(url, path);
				yield* session.expect(HtmlLocator.role('columnheader', { name: /./ })).toExist();
				yield* session.expect(named(/^Export/)).toBeAbsent();
			}
			const names = DemoApi.serves.flatMap((each) => ('queryName' in each ? [each.queryName] : []));
			expect(names.filter((name) => name.endsWith('Export'))).toEqual([
				'RepairExport',
				'PartExport'
			]);
		})
	));

test('a list that takes files writes the ID first, which finds the record again', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(many(3));
			const session = yield* openAt(url, '/parts?search=Hinge');
			yield* session.click(named(/^Export 1 part$/));
			yield* session.until(
				Effect.repeat(Effect.andThen(session.wait('1 second'), session.answered), {
					until: () => /File saved/.test(label(session) ?? '')
				}).pipe(Effect.asVoid, Effect.orDie)
			);
			const [head, line, ...others] = yield* linesOf;
			expect(head?.slice(0, 2)).toEqual(['ID', 'Name']);
			expect(others).toEqual([]);
			const found = yield* client.PartDetails({ id: line?.[0] ?? '' });
			expect(found?.record.name).toBe('Hinge');
			expect(line?.[1]).toBe('Hinge');
		})
	));

test('Cancel stops within one page and leaves no file', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(TWO_PAGES));
			const session = yield* openAt(url, '/repairs');
			yield* between(session, session.click(named('Cancel: Exporting repairs')));
			yield* session.wait('5 seconds');
			expect(session.inputs('RepairExport')).toHaveLength(1);
			expect(saved).toEqual([]);
			expect(told(session)).toContain('You canceled it. No file was saved.');
			yield* session.click(named('Close: Export of repairs'));
			yield* session.answered;
			yield* session.expect(opener).toBeAbsent();
		})
	));

test('the export goes on when the person opens another page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(TWO_PAGES));
			const session = yield* openAt(url, '/repairs');
			yield* between(
				session,
				Effect.gen(function* () {
					expect(label(session)).toBe('Your actions, Exporting repairs 0% done');
					yield* session.follow('/rooms');
				})
			);
			expect(yield* linesOf).toHaveLength(TWO_PAGES + 1);
			expect(label(session)).toBe('Your actions, File saved');
			yield* session.follow('/repairs');
			yield* session.answered;
			yield* session.expect(opener).toBeAbsent();
		})
	));

test('a right that ends in the middle leaves no file and says why', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(many(TWO_PAGES));
			const session = yield* openAt(url, '/repairs');
			yield* between(session, makeMember('1'));
			expect(saved).toEqual([]);
			expect(label(session)).toBe('Your actions, Export stopped');
			expect(told(session)).toContain(
				'Stopped, because you may no longer export repairs. No file was saved.'
			);
		})
	));

test('one export runs at a time, and the button of each list says so meanwhile', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(TWO_PAGES));
			const session = yield* openAt(url, '/repairs');
			const closed = Locator.and(EXPORT, Locator.attr('aria-disabled', 'true'));
			yield* session.expect(closed).toBeAbsent();
			yield* between(
				session,
				Effect.gen(function* () {
					yield* session.expect(closed).toExist();
					yield* session.follow('/overdue');
					yield* session.expect(closed).toExist();
				})
			);
			yield* session.expect(closed).toBeAbsent();
		})
	));

const endedInTheMiddle = Effect.gen(function* () {
	const { url, endSessionsOf } = yield* startDemo(many(TWO_PAGES));
	const session = yield* openAt(url, '/repairs');
	yield* between(session, endSessionsOf('1'));
	yield* session.expect(HtmlLocator.role('alertdialog')).toExist();
	expect(saved).toEqual([]);
	return session;
});

test('an export waits at the end of a session and goes on for the same person', () =>
	run(
		Effect.gen(function* () {
			const session = yield* endedInTheMiddle;
			yield* session.click(named(`Sign in as ${nameOf('1')}`));
			yield* session.answered;
			expect(yield* linesOf).toHaveLength(TWO_PAGES + 1);
		})
	));

test('another person who signs in after the end of a session gets nothing of the export', () =>
	run(
		Effect.gen(function* () {
			const session = yield* endedInTheMiddle;
			yield* session.click(HtmlLocator.role('combobox', { name: 'Person' }));
			yield* session.click(HtmlLocator.role('option', { name: new RegExp(nameOf('2')) }));
			yield* session.click(named(`Sign in as ${nameOf('2')}`));
			yield* session.answered;
			yield* session.wait('5 seconds');
			yield* session.answered;
			expect(saved).toEqual([]);
			yield* session.expect(row).toBeAbsent();
		})
	));

type Answered = ReturnType<NonNullable<PanelSources['exported']>>;
const sourceWith = (answer: () => Answered) =>
	pagesFrom(
		Layer.merge(
			DemoSources,
			Layer.succeed(PanelSource, { exported: () => Effect.suspend(answer) })
		) as typeof DemoSources
	);
const full = Array.from({ length: 1000 }, (_, index) => ({
	record: { id: String(index), title: 'Repair' },
	labels: {},
	place: null
}));

const ENDINGS: ReadonlyArray<readonly [reason: string, answer: () => Answered]> = [
	[
		'"Cost in coins" is closed to you',
		() =>
			Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'FieldUnseen', field: 'cost' } } as never)
	],
	[
		'its list is no longer there for you',
		() =>
			Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'LensMissing', lens: 'Late' } } as never)
	],
	[
		'its list is not complete yet after an update',
		() => Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'ListFilling' } } as never)
	],
	['the server gives no answer', () => Effect.fail({ _tag: 'Unknown' })],
	['the server gives no answer', () => Effect.never],
	['it has more than 100,000 rows', () => Effect.succeed({ rows: full, next: 'again' })],
	['the browser could not make the file', () => Effect.die('broken')]
];

test.each(ENDINGS)('an export without a file says that %s', (reason, answer) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(3));
			const session = yield* openAt(url, '/repairs', { views: sourceWith(answer) });
			yield* exportIn(session);
			expect(told(session)).toContain(`Stopped, because ${reason}. No file was saved.`);
			expect(saved).toEqual([]);
			yield* session.click(opener);
			yield* session.wait('1 second');
			expect(label(session)).toBe('Your actions, Export stopped');
			yield* session.click(opener);
			yield* session.click(named('Close: Export of repairs'));
			yield* session.settled;
			yield* session.expect(opener).toBeAbsent();
		})
	)
);

test('an answer that fails once is asked for again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(3));
			let calls = 0;
			const answer = () => {
				calls += 1;
				return calls === 1
					? Effect.fail({ _tag: 'Unknown' } as const)
					: Effect.succeed({ rows: full, next: null });
			};
			const session = yield* openAt(url, '/repairs', { views: sourceWith(answer) });
			yield* exportIn(session);
			expect(yield* linesOf).toHaveLength(full.length + 1);
		})
	));

test.each([
	['100001', true],
	['100000', false]
])('a list of %s rows closes its button: %s', (count, isClosed) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(many(3));
			const answered = (body: string, tag: string) =>
				tag === 'RepairCount' ? body.replace(/"value":3\b/, `"value":${count}`) : body;
			const session = yield* openAt(url, '/repairs', { changed: { answered } });
			yield* session
				.expect(named(`Export ${Number(count).toLocaleString('en')} repairs`))
				.toExist();
			const closed = Locator.and(
				EXPORT,
				Locator.attr('title', /^An export has at most 100,000 rows\./)
			);
			yield* isClosed ? session.expect(closed).toExist() : session.expect(closed).toBeAbsent();
		})
	)
);

class Asked extends Admin.Metric('Asked', { of: Quotes, title: 'Quotes asked' }) {}
class Offered extends Admin.Metric('Offered', {
	of: Quotes,
	title: 'Offered in total',
	sum: 'price'
}) {}
class Dear extends Admin.Metric('Dear', {
	of: Quotes,
	title: 'Has a dear quote',
	filters: { firm: ['2'] }
}) {}
class QuotedAdmin extends Admin.Panel('QuotedAdmin', {
	serves: DemoApi,
	resources: [Bookings, Rooms, Repairs, Parts, Accounts, Checklists, Firms, Quotes, Locations],
	cards: [
		{ inRowsOf: Repairs, through: 'repair', metrics: [Asked, Offered] },
		{ inRowsOf: Repairs, through: 'repair', metrics: [Dear], as: 'boolean' }
	]
}) {}
const quotedFrom = (sources: typeof DemoSources) =>
	pagesOf(QuotedAdmin, {
		title: 'Quoted',
		fieldTypes,
		sources,
		person: CurrentPerson,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
const quoted = quotedFrom(DemoSources);
const { Source: QuoteSource } = queriesOf(Quotes);
const quotesFilling = quotedFrom(
	Layer.effect(
		QuoteSource,
		Effect.map(QuoteSource, ({ tally, ...source }) => ({
			...source,
			...(tally && {
				tally: (counted: Admin.Counted<typeof Quotes>) =>
					counted.each?.isWhole
						? Effect.fail({ _tag: 'Rejected', rejection: { _tag: 'ListFilling' } } as never)
						: tally(counted)
			})
		}))
	).pipe(Layer.provideMerge(DemoSources)) as typeof DemoSources
);
const withQuotes = (count: number) => ({
	...many(count),
	quotes: [
		{ repair: 'r00001', firm: '1', price: 45.5 },
		{ repair: 'r00001', firm: '2', price: 1200 },
		{ repair: 'r01400', firm: '3', price: 7 }
	]
		.filter(({ repair }) => Number(repair.slice(1)) < count)
		.map((quote) => ({ ...quote, day: '2027-01-02' }))
});
const quotedLines = Effect.gen(function* () {
	const [head = [], ...lines] = yield* linesOf;
	const at = ['Title', 'Quotes asked', 'Offered in total', 'Has a dear quote'].map((title) =>
		head.indexOf(title)
	);
	return { head, rows: new Map(lines.map((cells) => [cells[0], at.map((each) => cells[each])])) };
});

test('the numbers from other records are in the file, for the rows of each page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(withQuotes(TWO_PAGES));
			const session = yield* openAt(url, '/repairs', { views: quoted });
			yield* exportIn(session);
			const { head, rows } = yield* quotedLines;
			expect(head.slice(0, 4)).toEqual([
				'Title',
				'Quotes asked',
				'Offered in total',
				'Has a dear quote'
			]);
			expect(rows.size).toBe(TWO_PAGES);
			expect(rows.get('Repair 1')).toEqual(['Repair 1', '2', '1245.5', 'Yes']);
			expect(rows.get('Repair 1400')).toEqual(['Repair 1400', '1', '7', 'No']);
			expect(rows.get('Repair 2')).toEqual(['Repair 2', '0', '0', 'No']);
		})
	));

test('a file whose numbers come from a list that still fills is not saved, and the list shows them', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(withQuotes(3));
			const session = yield* openAt(url, '/repairs', { views: quotesFilling });
			expect(session.rows().join()).toContain('1,245.5');
			yield* exportIn(session);
			expect(saved).toEqual([]);
			expect(told(session)).toContain(
				'Stopped, because its list is not complete yet after an update. No file was saved.'
			);
		})
	));

const { access } = Quotes;
afterEach(() => void Object.assign(Object.getPrototypeOf(Quotes), { access }));
const hidePrices = Effect.sync(
	() =>
		void Object.assign(Object.getPrototypeOf(Quotes), {
			access: { price: { hidden: () => true } }
		})
);

const setup = {
	panel: QuotedAdmin,
	fieldTypes,
	bound: bindFields(QuotedAdmin, fieldTypes),
	routes: { base: () => '' },
	personOf: personWith,
	holds: (id: string) => holds(personWith(id)),
	cellsOf: () => ({})
} as unknown as Parameters<typeof kitOf>[0];

test('a file with the numbers from other records goes back in as it is', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(withQuotes(3));
			const session = yield* openAt(url, '/repairs', { views: quoted });
			yield* exportIn(session);
			const [heads = [], ...lines] = yield* linesOf;
			yield* Effect.promise(() => setup.bound.load(Repairs));
			const takes = takesOf(kitOf(setup, entryOf(setup, Repairs)), '1');
			const file = { name: 'repairs.csv', size: 1, key: 'file', text: '', signs: [','] };
			const rows = lines.map((cells, at) => ({ line: at + 2, cells }));
			const { columns } = yield* bookOf(file, takes, { heads, rows });
			const why = 'Counted from other records. The import will leave it out.';
			expect(columns.slice(1, 4).map(({ head, stands }) => [head, stands])).toEqual([
				['Quotes asked', { _tag: 'Passed', why }],
				['Offered in total', { _tag: 'Passed', why }],
				['Has a dear quote', { _tag: 'Passed', why }]
			]);
			expect(columns.filter(({ stands }) => stands._tag === 'Unknown')).toEqual([]);
		})
	));

test('a file has no sum of a field that is hidden from the person', () =>
	run(
		Effect.gen(function* () {
			yield* hidePrices;
			const { url } = yield* startDemo(withQuotes(3));
			const session = yield* openAt(url, '/repairs', { views: quoted });
			yield* exportIn(session);
			const { head, rows } = yield* quotedLines;
			expect(head).not.toContain('Offered in total');
			expect(rows.get('Repair 1')).toEqual(['Repair 1', '2', undefined, 'Yes']);
		})
	));

test('a file saved after the right to the quotes ended has the rows without their numbers', () =>
	run(
		Effect.gen(function* () {
			const rights = endingFor('QuoteTally');
			const { url } = yield* startDemo(withQuotes(3));
			const session = yield* openAt(url, '/repairs', { views: quoted, changed: rights });
			rights.end();
			yield* session.wait('1 minute');
			yield* session.wait('5 seconds');
			yield* session.answered;
			yield* exportIn(session);
			const { head, rows } = yield* quotedLines;
			expect(head.slice(0, 2)).toEqual(['Title', 'Room']);
			expect(rows.size).toBe(3);
		})
	));

test('a sum whose field closes in the middle leaves no file and is named', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(withQuotes(3));
			const session = yield* openAt(url, '/repairs', { views: quoted });
			yield* between(session, hidePrices);
			expect(saved).toEqual([]);
			expect(told(session)).toContain(
				'Stopped, because "Offered in total" is closed to you. No file was saved.'
			);
		})
	));
