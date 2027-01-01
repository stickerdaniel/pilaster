import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const RECEPTION = '10';
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const roomOf = (id: string) => set.rooms.find((room) => room.id === id)?.name ?? '';
const partsOf = ({ partIds }: (typeof set.repairs)[number]) =>
	set.parts.flatMap(({ id, name }) => (partIds.includes(id) ? [name] : []));
const active = set.repairs.filter(({ archived }) => !archived);
const [target] = active as [(typeof active)[number]];
const secret = active.find(({ internal }) => internal) as (typeof active)[number];
const pageOf = ({ id }: { readonly id: string }) => `/repairs/${id}`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const heading = HtmlLocator.role('heading', { level: 1 });
const badge = Locator.attr('data-slot', 'badge');
const actionsOnPage = HtmlLocator.role('group', { name: 'Actions' });
const alert = HtmlLocator.role('alert');
const input = (label: string) => HtmlLocator.label(label);
const cost = input('Cost in coins (optional)');
const due = input('Due on (optional)');
const internal = HtmlLocator.role('checkbox', { name: 'Internal' });
const shown = (text: string) => Locator.text(text);
const way = (name: string) =>
	Locator.inside(
		HtmlLocator.role('navigation', { name: 'Repairs' }),
		HtmlLocator.role('link', { name: new RegExp(`^${name}`) })
	);
const choose = (session: Session, label: string, option: string) =>
	Effect.andThen(
		session.click(HtmlLocator.role('combobox', { name: label })),
		session.click(HtmlLocator.role('option', { name: option }))
	);
const describe = (session: Session, text: string) =>
	Effect.andThen(
		session.click(button('Show Markdown')),
		session.type(input('Description (optional)'), text)
	);
const save = (session: Session) => Effect.andThen(session.click(button('Save')), session.answered);
const hrefs = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')))
		.flatMap((node) => ('attrs' in node ? [String(node.attrs?.['href'])] : []));

test('one flat schema gives a list, a form, a page with its history and an archive', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/repairs' });
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Repairs');
			yield* session.expect(shown(`${active.length} repairs`)).toExist();
			expect(session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf)).toEqual([
				'',
				'Title',
				'Room',
				'Due on',
				'Cost in coins',
				'Trades',
				'Parts',
				'Actions'
			]);
			yield* session.click(button('New repair'));
			yield* session.answered;
			yield* session.expect(shown('Leave empty until there is an offer.')).toExist();
			yield* session.click(button('Create repair'));
			expect(session.root.all(alert).map(Locator.textOf)).toEqual([
				'Enter a title.',
				'Choose a room.'
			]);
			yield* session.type(input('Title'), 'Blinds torn');
			yield* choose(session, 'Room', 'Amber Lab');
			yield* session.type(due, '2026-12-05');
			yield* describe(session, 'The left one.');
			yield* session.click(button('Create repair'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown('Blinds torn created')).toExist();
			yield* session.expect(heading).toHaveText('Blinds torn');
			yield* Effect.sync(() => session.history.go(-1));
			yield* session.answered;
			expect(session.rows()[0]).toMatch(/^Blinds tornAmber LabDec 5, 2026---/);

			yield* session.follow(hrefs(session)[0] ?? '');
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Blinds torn');
			yield* session.expect(HtmlLocator.role('link', { name: 'Amber Lab' })).toExist();
			yield* session.click(button('Edit'));
			yield* session.answered;
			yield* session.type(cost, '80');
			yield* choose(session, 'Room', 'Birch Studio');
			yield* save(session);
			yield* session.expect(shown('Blinds torn saved')).toExist();
			yield* session.expect(shown('Room Amber Lab →changed to Birch Studio')).toExist();
			yield* session.expect(shown('Cost in coins - →changed to 80')).toExist();

			yield* session.click(button('Archive'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown('Blinds torn archived')).toExist();
			yield* session.expect(badge).toHaveText('Archived');
			expect(
				session.root
					.all(Locator.inside(actionsOnPage, HtmlLocator.role('button')))
					.map(Locator.textOf)
			).toEqual(['Restore']);

			yield* session.follow('/repairs');
			yield* session.answered;
			expect(session.rows().filter((text) => text.includes('Blinds torn'))).toEqual([]);
			yield* session.click(way('Archived'));
			yield* session.answered;
			expect(session.history.current().url).toBe('/repairs?archived=true');
			yield* session.expect(shown(`${set.repairs.length - active.length + 1} repairs`)).toExist();
			expect(session.rows()[0]).toContain('Blinds torn');
			yield* session.click(way('Active'));
			yield* session.answered;
			expect(session.history.current().url).toBe('/repairs');
			yield* session.expect(shown(`${active.length} repairs`)).toExist();
		})
	));

test('equal costs, the last filtered page and Previous after a reload on page 3 are right', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const priced = active.toSorted(
				(a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity) || (a.id < b.id ? -1 : 1)
			);
			const expected = (page: number) => priced.slice((page - 1) * 25, page * 25).map(pageOf);
			const first = yield* visit(url, { url: '/repairs?sort=cost.asc' });
			yield* first.answered;
			expect(hrefs(first)).toEqual(expected(1));
			for (const page of [2, 3]) {
				yield* first.click(button('Go to next page'));
				yield* first.answered;
				expect(hrefs(first)).toEqual(expected(page));
			}
			const reloaded = yield* visit(url, { url: first.history.current().url });
			yield* reloaded.answered;
			expect(hrefs(reloaded)).toEqual(expected(3));
			for (const page of [2, 1]) {
				yield* reloaded.click(button('Go to previous page'));
				yield* reloaded.answered;
				expect(hrefs(reloaded)).toEqual(expected(page));
			}

			const open = priced.filter(({ internal }) => !internal);
			yield* reloaded.follow('/repairs?sort=cost.asc&internal=false');
			yield* reloaded.answered;
			yield* reloaded.click(button('Go to last page'));
			yield* reloaded.answered;
			expect(hrefs(reloaded)).toEqual(
				open.slice(Math.floor((open.length - 1) / 25) * 25).map(pageOf)
			);
			yield* reloaded.expect(button('Go to next page')).toHaveAttribute('aria-disabled', 'true');
		})
	));

test('the reception finds no trace of an internal repair, and an open one leaves when it turns internal', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { person: RECEPTION, url: '/repairs?page_size=100' });
			yield* session.answered;
			const visible = active.filter(({ internal }) => !internal);
			expect(hrefs(session).toSorted()).toEqual(visible.map(pageOf).toSorted());
			yield* session.expect(shown(`${visible.length} repairs`)).toExist();
			yield* session.follow(pageOf(secret));
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Repair not found');

			yield* session.follow(pageOf(target));
			yield* session.answered;
			yield* session.streamed;
			yield* session.expect(heading).toHaveText(target.title);
			yield* session.click(button('Edit'));
			yield* session.answered;
			yield* session.click(internal);
			yield* save(session);
			yield* session
				.expect(alert)
				.toHaveText('With this, you could not open the repair yourself any more.');
			yield* session.click(internal);
			yield* session.expect(alert).toBeAbsent();
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();

			yield* client.UpdateRepair({ id: target.id, revision: 1, changes: { cost: 35 } });
			yield* session.streamed;
			yield* session.expect(shown('35')).toExist();
			yield* client.UpdateRepair({ id: target.id, revision: 2, changes: { internal: true } });
			yield* session.streamed;
			yield* session.expect(heading).toHaveText('Repair not found');
		})
	));

test('the page of a room is live for the reception, and its price stays on the server', () =>
	run(
		Effect.gen(function* () {
			const { url, client, clientOf } = yield* startDemo(few);
			const room = set.rooms[0] as (typeof set.rooms)[number];
			const session = yield* visit(url, { person: RECEPTION, url: `/rooms/${room.id}` });
			yield* session.answered;
			yield* session.streamed;
			yield* client.ChangeRoom({ roomId: room.id, changes: { name: 'Attic', rate: 777 } });
			yield* session.streamed;
			yield* session.expect(heading).toHaveText('Attic');
			const reception = yield* clientOf(RECEPTION);
			const answers = [
				yield* reception.RoomDetails({ id: room.id }),
				yield* reception.RoomChanges.get(room.id),
				yield* Effect.flip(reception.RoomLog.get(room.id))
			];
			expect(JSON.stringify(answers)).not.toMatch(/\b777\b/);
			expect(answers[2]).toMatchObject({ _tag: 'RecordHidden' });
		})
	));

const twoEdits = Effect.fn(function* (url: string) {
	const a = yield* visit(url, { person: '4', url: `${pageOf(target)}/edit` });
	const b = yield* visit(url, { person: '5', url: `${pageOf(target)}/edit` });
	yield* a.answered;
	yield* b.answered;
	return { a, b };
});

test('a second save of the same fields is refused, keeps the input, and one click takes theirs', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoEdits(url);
			yield* a.type(cost, '300');
			yield* choose(a, 'Room', 'Birch Lab');
			yield* a.type(due, '');
			yield* b.type(cost, '400');
			yield* choose(b, 'Room', 'Dune Lab');
			yield* b.type(due, '2027-03-01');
			yield* describe(b, 'Bring a ladder.');
			yield* save(a);
			yield* save(b);
			const by = nameOf('4');
			expect(b.root.all(alert).map(Locator.textOf)).toEqual([
				`${by} changed it to Birch Lab while you typed.`,
				`${by} changed it to 300 while you typed.`,
				`${by} emptied it while you typed.`
			]);
			yield* b.expect(cost).toHaveValue('400');
			yield* b.expect(due).toHaveValue('2027-03-01');

			const room = HtmlLocator.role('combobox', { name: 'Room' });
			yield* b.click(button('Use Birch Lab for room'));
			yield* b.expect(room).toHaveText('Birch Lab');
			yield* b.click(button('Use empty for due on'));
			yield* b.expect(due).toHaveValue('');
			expect(b.root.all(alert).map(Locator.textOf)).toEqual([
				`${by} changed it to 300 while you typed.`
			]);
			yield* b.expect(button('Use empty for due on')).toBeAbsent();
			yield* b.click(button('Keep 400 for cost in coins'));
			expect(b.root.all(alert)).toEqual([]);
			yield* b.expect(surface).toExist();
			yield* b.expect(cost).toHaveValue('400');
			yield* b.expect(shown('2 unsaved changes')).toExist();
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			const details = yield* client.RepairDetails({ id: target.id });
			expect(details?.record).toMatchObject({
				cost: 400,
				due: null,
				description: 'Bring a ladder.',
				roomId: set.rooms.find(({ name }) => name === 'Birch Lab')?.id
			});
		})
	));

test('changes of two people in different fields both stay', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const { a, b } = yield* twoEdits(url);
			yield* a.type(cost, '300');
			yield* b.type(input('Title'), 'Heating is out');
			yield* save(a);
			yield* save(b);
			yield* b.expect(surface).toBeAbsent();
			const details = yield* client.RepairDetails({ id: target.id });
			expect(details?.record).toMatchObject({ cost: 300, title: 'Heating is out', revision: 3 });
			expect(details?.labels).toMatchObject({ roomId: roomOf(target.roomId) });
		})
	));

test('a repair that somebody else has archived refuses both the save and a second archive', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo({ ...few, quotes: [] });
			const { a, b } = yield* twoEdits(url);
			yield* a.type(cost, '300');
			yield* b.click(button('Cancel'));
			yield* b.answered;
			yield* b.hold(['ArchiveRepair']);
			yield* b.click(button('Archive'));
			yield* b.progressed;
			yield* client.ArchiveRepair({ id: target.id });
			yield* save(a);
			yield* a
				.expect(alert)
				.toHaveText(
					`${target.title} was not saved${nameOf('1')} archived it. Nobody can change an archived repair.`
				);
			yield* a.expect(cost).toHaveValue('300');
			yield* b.answered;
			yield* b.expect(alert).toHaveText(new RegExp(`^${target.title} is already archived`));
		})
	));

const tags = HtmlLocator.role('combobox', { name: 'Tags (optional)' });
const box = (name: string) => HtmlLocator.role('checkbox', { name });
const offered = (session: Session) =>
	session.root.all(HtmlLocator.role('option')).map(Locator.textOf);
const addTag = Effect.fn(function* (session: Session, tag: string) {
	yield* session.focus(tags);
	yield* session.type(tags, tag);
	yield* session.press('Enter');
});

test('the list, the page, the form and the history name several choices in the order of the declaration', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const changes = { affects: ['noise', 'light'], trades: ['locks', 'electrics'] } as const;
			yield* client.UpdateRepair({ id: target.id, revision: 1, changes });
			const session = yield* visit(url, { url: `/repairs?q=${encodeURIComponent(target.title)}` });
			yield* session.answered;
			expect(session.rows().filter((row) => row.includes('Electrics, Locks'))).toHaveLength(1);

			yield* session.follow(pageOf(target));
			yield* session.answered;
			yield* session.expect(shown('Light, Noise')).toExist();
			yield* session.expect(shown('Electrics, Locks')).toExist();
			yield* session.click(button('Edit'));
			yield* session.answered;
			const chips = session.root.all(Locator.attr('data-slot', 'combobox-chip'));
			expect(chips.map(Locator.textOf)).toEqual([
				'Electrics',
				'Locks',
				...partsOf(target),
				...target.tags
			]);
			yield* session.click(box('Water'));
			yield* session.click(box('Heating'));
			yield* session.click(box('Noise'));
			yield* save(session);
			yield* session.expect(shown('Light, Heating, Water')).toExist();
			yield* session.expect(shown('Affects: Heating and Water added, Noise removed')).toExist();
		})
	));

test('a new tag is offered on the next repair of the same form', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/repairs/new' });
			yield* session.answered;
			yield* session.type(input('Title'), 'Blinds torn');
			yield* choose(session, 'Room', 'Amber Lab');
			yield* addTag(session, 'Sun side');
			yield* session.click(box('Create another'));
			yield* session.click(button('Create repair'));
			yield* session.answered;
			yield* session.expect(shown('Blinds torn created')).toExist();
			yield* session.expect(button('Remove Sun side')).toBeAbsent();
			yield* session.click(tags);
			expect(offered(session)).toContain('Sun side');
		})
	));

test('the reception is not offered a tag that only internal repairs have', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const [hidden = ''] = secret.tags;
			const offers = Effect.fn(function* (person: string) {
				const session = yield* visit(url, { person, url: `${pageOf(target)}/edit` });
				yield* session.answered;
				yield* session.click(tags);
				return offered(session);
			});
			expect(yield* offers('1')).toContain(hidden);
			const seen = yield* offers(RECEPTION);
			expect(seen).toContain('Winter');
			expect(seen).not.toContain(hidden);
		})
	));

const attic = {
	roomId: 'attic',
	name: 'Attic',
	capacity: 2,
	icom: false,
	rate: null,
	notes: ''
} as const;

test.each([
	['a new repair', '/repairs/new', 'Create repair'],
	['an old one', `${pageOf(target)}/edit`, 'Save']
])('a room closed under the open form of %s is refused at its input', (_, page, submit) =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			yield* client.AddRoom(attic);
			const session = yield* visit(url, { url: page });
			const room = HtmlLocator.role('combobox', { name: 'Room' });
			const send = Effect.andThen(session.click(button(submit)), session.answered);
			yield* session.answered;
			yield* session.type(input('Title'), 'Skylight leaks');
			yield* choose(session, 'Room', 'Attic');
			yield* client.CloseRoom({ roomId: 'attic' });
			yield* send;
			expect(session.root.all(alert).map(Locator.textOf)).toEqual([
				'Attic can no longer be chosen. Choose another one.'
			]);
			yield* session.expect(room).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(room).toHaveText('Attic');
			yield* session.expect(input('Title')).toHaveValue('Skylight leaks');
			yield* choose(session, 'Room', 'Amber Lab');
			yield* session.expect(alert).toBeAbsent();
			yield* send;
			yield* session.expect(surface).toBeAbsent();
			const { entries } = yield* client.RepairPage({
				search: 'Skylight',
				filters: {},
				sort: { by: 'title', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ labels }) => labels)).toMatchObject([{ roomId: 'Amber Lab' }]);
		})
	)
);

test('a new room can be chosen at once, a closed one cannot, and its name stays on its repairs', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			yield* client.AddRoom(attic);
			const session = yield* visit(url, { url: `${pageOf(target)}/edit` });
			yield* session.answered;
			yield* choose(session, 'Room', 'Attic');
			yield* save(session);
			yield* client.CloseRoom({ roomId: 'attic' });
			yield* session.follow(`${pageOf(target)}/edit`);
			yield* session.answered;
			const room = HtmlLocator.role('combobox', { name: 'Room' });
			yield* session.expect(room).toHaveText('Attic');
			yield* session.click(room);
			const options = () =>
				session.root
					.all(HtmlLocator.role('option'))
					.map(Locator.textOf)
					.filter((text) => text !== 'New room');
			expect(options()).toHaveLength(set.rooms.length + 1);
			yield* session.follow(`${pageOf(active[1] ?? target)}/edit`);
			yield* session.answered;
			yield* session.click(room);
			expect(options()).toHaveLength(set.rooms.length);
			expect(options()).not.toContain('Attic');
			const again = { roomId: 'attic', name: 'Loft', capacity: 9, icom: false, rate: 1, notes: '' };
			expect((yield* Effect.flip(client.AddRoom(again)))._tag).toBe('RoomExists');
		})
	));
