import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { beforeAll, expect, test } from 'vitest';
import type { SavedView } from '#repo/core/internal';
import { OtherTabs } from '#repo/ui/internal';
import { generateFixtures } from './fixtures.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const [OFFICE, COLLEAGUE, RECEPTION] = ['1', '4', '10'];

type Demo = Effect.Success<ReturnType<typeof startDemo>>;
type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const run = <A, E>(scenario: (demo: Demo) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(startDemo(few), scenario)));

const freshStore = Effect.provide(
	KeyValueStore.KeyValueStore,
	Layer.fresh(KeyValueStore.layerMemory)
);

const NARROWED = '/repairs?search=a&internal=false&sort=cost.desc';
const FILTERED = '/repairs?internal=false';

const opens = Effect.fn(function* (
	{ url: api }: Demo,
	url: string,
	options: { readonly person?: string; readonly store?: KeyValueStore.KeyValueStore } = {}
) {
	const session = yield* visit(api, { url, measured: true, ...options });
	yield* session.answered;
	return session;
});

const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const goTo = Effect.fn(function* (session: Session, link: Target) {
	const [node] = session.root.all(link);
	const href = node && 'attrs' in node ? node.attrs?.['href'] : undefined;
	expect(href).toBeDefined();
	yield* session.follow(String(href));
	yield* session.answered;
});
const textsOf = (session: Session, target: Target) => session.root.all(target).map(Locator.textOf);
const dialog = HtmlLocator.role('dialog', { name: /view$/ });
const inDialog = (target: Target) => Locator.inside(dialog, target);
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const menu = HtmlLocator.role('navigation', { name: 'Menu' });
const inMenu = (name: string) => Locator.inside(menu, HtmlLocator.role('link', { name }));
const field = HtmlLocator.role('combobox', { name: 'Search' });
const viewName = Locator.attr('data-slot', 'view-name');
const notice = Locator.inside(Locator.tag('main'), HtmlLocator.role('status'));
const columnsIn = (session: Session) =>
	textsOf(session, HtmlLocator.role('columnheader')).filter(
		(title) => title && title !== 'Actions'
	);
const addressOf = ({ history }: Session) =>
	new URL(history.entries()[history.index()] ?? '', 'http://localhost').searchParams;
const alertsIn = (session: Session) => textsOf(session, inDialog(HtmlLocator.role('alert')));

const nameIt = Effect.fn(function* (session: Session, name: string, submit = 'Save view') {
	yield* session.type(inDialog(HtmlLocator.label('Name')), name);
	yield* press(session, inDialog(button(submit)));
});
const saveView = Effect.fn(function* (session: Session, name: string) {
	yield* press(session, button('Save view'));
	yield* nameIt(session, name);
});
const pickOf = Effect.fn(function* (session: Session, name: string, action: string) {
	yield* press(session, button(`View "${name}"`));
	yield* press(session, item(action));
});
const search = Effect.fn(function* (session: Session, text: string) {
	yield* press(session, button('Search everything'));
	yield* session.type(field, text);
	yield* session.wait('300 millis');
	yield* session.answered;
	return textsOf(
		session,
		Locator.inside(HtmlLocator.role('group', { name: 'Saved views' }), HtmlLocator.role('option'))
	).map((row) => row.replace(/\s+/g, ' ').trim());
});

const view = (id: string, more: Partial<SavedView> = {}): SavedView => ({
	id,
	name: `View ${id}`,
	resource: 'Repairs',
	search: '',
	filters: { internal: [false] },
	sort: null,
	...more
});
const keeps = Effect.fn(function* (
	{ clientOf }: Demo,
	person: string,
	...views: readonly SavedView[]
) {
	const client = yield* clientOf(person);
	yield* client.PilasterArrange({
		id: person,
		changes: views.map((view) => ({ _tag: 'KeepView', view }))
	});
});
const viewsOf = Effect.fn(function* ({ clientOf }: Demo, person = OFFICE) {
	const client = yield* clientOf(person);
	return (yield* client.PilasterPulse({ desk: null })).desk?.views ?? [];
});

beforeAll(() =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, FILTERED);
			const comes = Effect.fn(function* (target: Target) {
				while (session.root.all(target).length === 0) {
					yield* Effect.promise(() => pause(20));
					yield* session.settled;
				}
			});
			yield* comes(button('Save view'));
			yield* session.click(button('Save view'));
			yield* comes(dialog);
		})
	)
);

test('a view opens the same search, filters, order and columns, from the menu, on another device and by its address', () =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, NARROWED);
			yield* press(session, button('Columns'));
			yield* press(session, HtmlLocator.label('Trades'));
			yield* press(session, button('Columns'));
			const [rows, columns] = [session.rows(), columnsIn(session)];
			expect(columns).not.toContain('Trades');
			yield* saveView(session, 'Costly in public');
			expect(textsOf(session, viewName)).toEqual(['Costly in public']);
			expect(session.rows()).toEqual(rows);
			const [kept] = yield* viewsOf(demo);
			expect(kept).toMatchObject({
				name: 'Costly in public',
				resource: 'Repairs',
				search: 'a',
				filters: { internal: [false] },
				sort: { by: 'cost', descending: true }
			});

			const other = yield* opens(demo, '/rooms', { store: yield* freshStore });
			yield* goTo(other, inMenu('Costly in public'));
			expect(other.rows()).toEqual(rows);
			expect(columnsIn(other)).toEqual(columns);
			expect(textsOf(other, viewName)).toEqual(['Costly in public']);

			const [address = ''] = other.history.entries().slice(-1);
			const third = yield* opens(demo, address, { store: yield* freshStore });
			expect(third.rows()).toEqual(rows);
			expect(columnsIn(third)).toEqual(columns);
			yield* session.expect(button('Reset')).toBeAbsent();
		})
	));

test.each([
	'cost=50..100',
	'cost=..60',
	'cost=',
	'due=2027-01-01..2027-01-20',
	'due=',
	'description=THE+DOOR',
	'internal=true&internal=false&cost=&cost=50..'
])('a view keeps the filters of %s', (query) =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, `/repairs?${query}`);
			yield* saveView(session, 'Kept');
			const other = yield* opens(demo, '/rooms', { store: yield* freshStore });
			yield* goTo(other, inMenu('Kept'));
			expect(textsOf(other, viewName)).toEqual(['Kept']);
			expect(textsOf(other, notice)).toEqual(textsOf(session, notice));
			expect(other.rows()).toEqual(session.rows());
			const [before, after] = [session, other].map((each) => {
				const asked = addressOf(each);
				return ['internal', 'cost', 'due', 'description'].map((field) => asked.getAll(field));
			});
			expect(after).toEqual(before);
		})
	)
);

test('a changed list offers to save it, to save it as new and to go back to the view', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Public' }));
			const session = yield* opens(demo, `${FILTERED}&saved_view=one`);
			const isOffered = (name: string) => session.root.all(button(name)).length === 1;
			const offers = () => ['Save', 'Save as new', 'Reset', 'Clear'].map(isOffered);
			expect(offers()).toEqual([false, false, false, false]);

			yield* session.follow('/repairs?internal=true&saved_view=one');
			yield* session.answered;
			expect(textsOf(session, viewName)).toEqual(['Public, changed']);
			expect(offers()).toEqual([true, true, true, false]);
			yield* session.expect(HtmlLocator.role('img', { name: /^In the view: / })).toExist();
			yield* press(session, button('Reset'));
			expect(addressOf(session).getAll('internal')).toEqual(['false']);
			expect(textsOf(session, viewName)).toEqual(['Public']);

			for (const order of ['due.desc', 'cost.asc']) {
				yield* session.follow(`${FILTERED}&sort=${order}&saved_view=one`);
				yield* session.answered;
				expect(offers()).toEqual([true, true, true, false]);
				yield* press(session, button('Reset'));
				expect(offers()).toEqual([false, false, false, false]);
			}

			yield* press(session, button('Columns'));
			yield* press(session, HtmlLocator.label('Trades'));
			yield* press(session, button('Columns'));
			expect(columnsIn(session)).not.toContain('Trades');
			expect(offers()).toEqual([true, true, true, false]);
			yield* press(session, button('Reset'));
			expect(columnsIn(session)).toContain('Trades');
			expect(offers()).toEqual([false, false, false, false]);

			yield* session.follow('/repairs?internal=true&saved_view=one');
			yield* session.answered;
			yield* press(session, button('Save'));
			expect(offers()).toEqual([false, false, false, false]);
			expect(yield* viewsOf(demo)).toMatchObject([
				{ id: 'one', name: 'Public', filters: { internal: [true] } }
			]);

			yield* session.follow('/repairs?internal=false&saved_view=one');
			yield* session.answered;
			yield* press(session, button('Save as new'));
			yield* nameIt(session, 'Everybody reads it');
			expect(textsOf(session, viewName)).toEqual(['Everybody reads it']);
			expect((yield* viewsOf(demo)).map(({ name, filters }) => [name, filters])).toEqual([
				['Public', { internal: [true] }],
				['Everybody reads it', { internal: [false] }]
			]);
		})
	));

test('columns that a person changes in a view leave the columns of the list alone', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { columns: ['title', 'cost'] }));
			const session = yield* opens(demo, `${FILTERED}&saved_view=one`);
			expect(columnsIn(session)).toEqual(['Title', 'Cost in coins']);
			yield* press(session, button('Columns'));
			yield* press(session, HtmlLocator.label('Due on'));
			yield* press(session, button('Columns'));
			expect(columnsIn(session)).toEqual(['Title', 'Due on', 'Cost in coins']);
			yield* session.follow('/repairs');
			yield* session.answered;
			expect(columnsIn(session)).toContain('Trades');
			yield* session.follow(`${FILTERED}&saved_view=one`);
			yield* session.answered;
			expect(columnsIn(session)).toEqual(['Title', 'Cost in coins']);
		})
	));

test('the one search finds a view by its name, under the new one after renaming, and never after removing', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Overdue in Berlin' }));
			yield* keeps(demo, COLLEAGUE, view('two', { name: 'Overdue in Hamburg' }));
			const session = yield* opens(demo, '/rooms');
			expect(yield* search(session, 'overdue')).toEqual(['Overdue in Berlin View of Repairs']);
			yield* goTo(
				session,
				Locator.inside(HtmlLocator.role('group', { name: 'Saved views' }), Locator.tag('a'))
			);
			expect(addressOf(session).getAll('internal')).toEqual(['false']);
			expect(textsOf(session, viewName)).toEqual(['Overdue in Berlin']);

			yield* pickOf(session, 'Overdue in Berlin', 'Rename');
			yield* nameIt(session, 'Late in Berlin', 'Rename');
			expect(textsOf(session, viewName)).toEqual(['Late in Berlin']);
			expect(yield* search(session, 'overdue')).toEqual([]);
			yield* session.type(field, 'berlin');
			yield* session.wait('300 millis');
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('option', { name: /Late in Berlin/ })).toExist();

			yield* pickOf(session, 'Late in Berlin', 'Remove');
			yield* session.expect(inMenu('Late in Berlin')).toBeAbsent();
			expect(yield* search(session, 'berlin')).toEqual([]);
			expect(yield* viewsOf(demo)).toEqual([]);
		})
	));

test('a removed view leaves the list as it is, Undo brings it back, and it can go again', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Public' }));
			const session = yield* opens(demo, `${FILTERED}&saved_view=one`);
			const rows = session.rows();
			yield* pickOf(session, 'Public', 'Remove');
			expect(session.rows()).toEqual(rows);
			expect(textsOf(session, viewName)).toEqual([]);
			yield* session.expect(button('Save view')).toExist();
			yield* press(session, button('Undo'));
			expect(textsOf(session, viewName)).toEqual(['Public']);
			expect(yield* viewsOf(demo)).toEqual([view('one', { name: 'Public' })]);
			yield* pickOf(session, 'Public', 'Remove');
			expect(yield* viewsOf(demo)).toEqual([]);
		})
	));

test('a view that Undo brought back stays when another tab writes what it knew during the removal', () =>
	run((demo) =>
		Effect.gen(function* () {
			const store = yield* freshStore;
			yield* keeps(demo, OFFICE, view('one', { name: 'Public' }));
			const session = yield* opens(demo, `${FILTERED}&saved_view=one`, { store });
			const removal = yield* session.delayNext('PilasterArrange');
			yield* session.click(button('View "Public"'));
			yield* session.click(item('Remove'));
			yield* session.until(removal.caught);
			const during = JSON.parse((yield* store.get(`signed-in/${OFFICE}/views`)) ?? '{}');
			yield* removal.release;
			yield* session.answered;
			yield* session.expect(inMenu('Public')).toBeAbsent();
			yield* press(session, button('Undo'));
			yield* session.play.mounted(OtherTabs, { views: during });
			yield* session.answered;
			yield* session.expect(inMenu('Public')).toExist();
			expect(yield* viewsOf(demo)).toEqual([view('one', { name: 'Public' })]);
		})
	));

test('a view with a filter that is closed to the person opens without it, says so, and keeps it when it is saved', () =>
	run((demo) =>
		Effect.gen(function* () {
			const kept = view('one', {
				name: 'Expensive',
				resource: 'Rooms',
				filters: { rate: [{ from: 3 }], status: ['open'] }
			});
			yield* keeps(demo, RECEPTION, kept);
			const session = yield* opens(demo, '/bookings', { person: RECEPTION });
			yield* goTo(session, inMenu('Expensive'));
			expect(addressOf(session).has('rate')).toBe(false);
			expect(addressOf(session).getAll('status')).toEqual(['open']);
			expect(textsOf(session, notice).join()).toContain(
				'This view also filters by Coins per hour, which is closed to you.'
			);
			yield* session.expect(button('Save')).toBeAbsent();
			yield* session.follow('/rooms?status=closed&saved_view=one');
			yield* session.answered;
			yield* press(session, button('Save'));
			expect(yield* viewsOf(demo, RECEPTION)).toMatchObject([
				{ filters: { rate: [{ from: 3 }], status: ['closed'] } }
			]);
		})
	));

test('a view with a filter that the list no longer has opens without it and says so', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(
				demo,
				OFFICE,
				view('one', {
					filters: { gone: ['a'], internal: [false, 'maybe'] },
					columns: ['title', 'gone']
				})
			);
			const session = yield* opens(demo, '/rooms');
			yield* goTo(session, inMenu('View one'));
			expect(addressOf(session).getAll('internal')).toEqual(['false']);
			expect(columnsIn(session)).toEqual(['Title']);
			expect(textsOf(session, notice).join()).toContain(
				'This view had a filter that the list no longer has.'
			);
			yield* session.expect(button('Save')).toBeAbsent();
		})
	));

test('a view stands with its right alone, in the menu, in the search and at its address', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, RECEPTION, view('one', { name: 'Late', lens: 'Overdue', filters: {} }));
			yield* keeps(demo, OFFICE, view('two', { name: 'Late', lens: 'Overdue', filters: {} }));
			const session = yield* opens(demo, '/repairs?saved_view=two', { person: RECEPTION });
			yield* session.expect(inMenu('Late')).toBeAbsent();
			expect(textsOf(session, viewName)).toEqual([]);
			expect(yield* search(session, 'late')).toEqual([]);
			const office = yield* opens(demo, '/repairs');
			yield* goTo(office, inMenu('Late'));
			expect(textsOf(office, viewName)).toEqual(['Late']);
			expect(textsOf(office, HtmlLocator.role('heading', { level: 1 }))).toEqual(['Overdue']);
		})
	));

test('two devices that save a view at the same moment have both, and each shows the other within a minute', () =>
	run((demo) =>
		Effect.gen(function* () {
			const one = yield* opens(demo, FILTERED);
			const other = yield* opens(demo, FILTERED, { store: yield* freshStore });
			for (const [session, name] of [
				[one, 'Laptop'],
				[other, 'Phone']
			] as const) {
				yield* press(session, button('Save view'));
				yield* session.type(inDialog(HtmlLocator.label('Name')), name);
			}
			yield* Effect.all(
				[one, other].map((session) => press(session, inDialog(button('Save view')))),
				{ concurrency: 'unbounded' }
			);
			expect((yield* viewsOf(demo)).map(({ name }) => name).toSorted()).toEqual([
				'Laptop',
				'Phone'
			]);
			for (const session of [one, other]) {
				yield* session.wait('1 minute');
				yield* session.answered;
				yield* session.expect(inMenu('Laptop')).toExist();
				yield* session.expect(inMenu('Phone')).toExist();
			}
		})
	));

test('a save whose answer got lost counts once when the person sends it again', () =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, FILTERED);
			yield* press(session, button('Save view'));
			yield* session.type(inDialog(HtmlLocator.label('Name')), 'Public');
			yield* demo.dropReplyTo('PilasterArrange');
			yield* session.click(inDialog(button('Save view')));
			for (let second = 0; second < 20; second += 1) yield* session.wait('1 second');
			yield* session.answered;
			if (session.root.all(dialog).length > 0)
				yield* press(session, inDialog(button('Send again')));
			expect((yield* viewsOf(demo)).map(({ name }) => name)).toEqual(['Public']);
			expect(textsOf(session, viewName)).toEqual(['Public']);
		})
	));

test('a tab whose answer is older than the save in another tab keeps the saved view', () =>
	run((demo) =>
		Effect.gen(function* () {
			const store = yield* freshStore;
			const [one, other] = [
				yield* opens(demo, FILTERED, { store }),
				yield* opens(demo, '/rooms', { store })
			];
			const slow = yield* other.delayNext('PilasterPulse');
			yield* other.wait('30 seconds');
			yield* other.until(slow.caught);
			yield* one.wait('1 minute');
			yield* saveView(one, 'Public');
			const kept = yield* store.get(`signed-in/${OFFICE}/views`);
			yield* other.play.mounted(OtherTabs, { views: JSON.parse(kept ?? '{}') });
			yield* other.expect(inMenu('Public')).toExist();
			yield* slow.release;
			yield* other.answered;
			yield* other.expect(inMenu('Public')).toExist();
		})
	));

test('a name is there, has at most 200 characters, and stands once for a list', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Public' }));
			yield* keeps(
				demo,
				OFFICE,
				view('two', { name: 'Elsewhere', resource: 'Rooms', filters: {} })
			);
			const session = yield* opens(demo, FILTERED);
			yield* press(session, button('Save view'));
			yield* press(session, inDialog(button('Save view')));
			expect(alertsIn(session)).toEqual(['Enter a name.']);
			yield* nameIt(session, 'a'.repeat(201));
			expect(alertsIn(session)).toEqual(['A name has at most 200 characters.']);
			yield* nameIt(session, 'PUBLIC');
			expect(alertsIn(session)).toEqual(['Another view of this list has the name.']);
			yield* nameIt(session, 'Elsewhere');
			expect(textsOf(session, viewName)).toEqual(['Elsewhere']);
			expect(yield* viewsOf(demo)).toHaveLength(3);
		})
	));

test('a view that another device removed is told on saving, and stands as a new one after that', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Public' }));
			const session = yield* opens(demo, '/repairs?internal=true&saved_view=one');
			const client = yield* demo.clientOf(OFFICE);
			yield* client.PilasterArrange({ id: OFFICE, changes: [{ _tag: 'DropView', id: 'one' }] });
			yield* press(session, button('Save'));
			expect(textsOf(session, Locator.attr('data-slot', 'toast')).join()).toContain(
				'It was removed on another device.'
			);
			expect(yield* viewsOf(demo)).toEqual([]);
			expect(addressOf(session).getAll('internal')).toEqual(['true']);
			yield* saveView(session, 'Public again');
			expect(yield* viewsOf(demo)).toMatchObject([
				{ name: 'Public again', filters: { internal: [true] } }
			]);
		})
	));

test('a sign-out leaves no view in the browser, and the next sign-in brings it back', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* keeps(demo, OFFICE, view('one', { name: 'Public', search: 'quillfeather' }));
			const store = yield* freshStore;
			const kept = Effect.gen(function* () {
				const values = yield* Effect.forEach(yield* store.keys, (key) => store.get(key));
				return values.join(' ');
			});
			const session = yield* opens(demo, '/rooms', { store });
			yield* session.expect(inMenu('Public')).toExist();
			expect(yield* kept).toContain('quillfeather');
			yield* session.follow('/sign-out');
			yield* session.answered;
			expect(yield* kept).not.toContain('quillfeather');
			const again = yield* opens(demo, '/rooms', { store });
			yield* again.expect(inMenu('Public')).toExist();
		})
	));

test('a person who changed the columns of a list alone may save it', () =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, '/repairs');
			yield* session.expect(button('Save view')).toBeAbsent();
			yield* press(session, button('Columns'));
			yield* press(session, HtmlLocator.label('Trades'));
			yield* press(session, button('Columns'));
			yield* saveView(session, 'Short');
			expect((yield* viewsOf(demo)).map(({ name, columns }) => [name, columns])).toEqual([
				['Short', expect.not.arrayContaining(['trades'])]
			]);
		})
	));

test('the menu and a list without a saved view stand as before', () =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, '/repairs');
			yield* session.expect(button('Save view')).toBeAbsent();
			yield* session.expect(viewName).toBeAbsent();
			expect(
				textsOf(session, Locator.inside(menu, HtmlLocator.role('list', { name: /views/ })))
			).toEqual([]);
			expect(yield* search(session, 'repairs')).toEqual([]);
		})
	));
