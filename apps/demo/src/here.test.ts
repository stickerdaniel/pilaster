import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { PanelSource } from '#repo/core/internal';
import { ReadPulse } from '#repo/ui/internal';
import { DemoAdmin } from './admin.ts';
import { generateFixtures } from './fixtures.ts';
import { DemoSources, pagesWith } from './pages.ts';
import { Repairs } from './repairs/Repairs.ts';
import { button, surface, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [first, second] = set.repairs.filter(({ archived }) => !archived) as [
	(typeof set.repairs)[number],
	(typeof set.repairs)[number]
];
const far = set.repairs[39] as (typeof set.repairs)[number];
const archived = set.repairs.find((repair) => repair.archived) as (typeof set.repairs)[number];
const at = { resource: 'Repairs', id: first.id };
const [page, form, list] = [`/repairs/${first.id}`, `/repairs/${first.id}/edit`, '/repairs'];
const [ADA, BEN] = ['1', '2'];
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const roomNamed = (id: string) => set.rooms.find((room) => room.id === id)?.name ?? '';
const title = HtmlLocator.label('Title');

const { showsWhoIsHere } = DemoAdmin;
const { shape } = Repairs.update;
afterEach(() => {
	Object.assign(DemoAdmin, { showsWhoIsHere });
	Object.assign(Repairs.update, { shape });
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const works = JSON.stringify({
	id: 'elsewhere',
	resource: 'Repairs',
	action: 'Archive',
	began: Date.now(),
	count: 1204,
	done: 1,
	left: 0,
	stands: { _tag: 'Working', done: 1, total: 1204, beside: 0 }
});
const elsewhere = {
	answered: (body: string, tag: string) =>
		tag === 'PilasterPulse'
			? body.replaceAll(/"runs":\[.*?\],"desk"/g, `"runs":[${works}],"desk"`)
			: body
};

type Session = Effect.Success<ReturnType<typeof visit>>;

const open = Effect.fn(function* (
	api: string,
	person: string,
	url: string,
	signedIn = new Map<string, string>()
) {
	const session = yield* visit(api, { person, url, signedIn });
	yield* session.answered;
	return session;
});
const spoken = Locator.and(
	HtmlLocator.role('status'),
	Locator.not(Locator.attr('class', 'sr-only'))
);
const lines = (session: Session) =>
	session.root
		.all(spoken)
		.map(Locator.textOf)
		.filter((text) => text === '' || text.includes('editing'));
const wordsOf = (session: Session) =>
	session
		.inputs('PilasterPulse')
		.flatMap(({ here }) => (here ? [here as Readonly<Record<string, unknown>>] : []));
const go = (session: Session, href: string) =>
	Effect.andThen(session.follow(href), session.answered);
const later = (session: Session, halfMinutes = 1) =>
	Effect.forEach(
		Array.from({ length: halfMinutes }),
		() => Effect.andThen(session.wait('30 seconds'), session.answered),
		{ discard: true }
	);
const tell = (session: Session, event: Event) =>
	Effect.andThen(
		Effect.sync(() => session.tabEvents.dispatchEvent(event)),
		session.answered
	);

test('a person reads at once who edits the record, and nobody reads who only looks at it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const ada = yield* open(url, ADA, form);
			const ben = yield* open(url, BEN, page);
			expect(lines(ben)).toEqual([`${nameOf(ADA)} is editing`]);
			yield* later(ada, 2);
			expect(lines(ada)).not.toContainEqual(expect.stringContaining('editing'));
			yield* go(ben, form);
			expect(lines(ben)).toContain(`${nameOf(ADA)} is editing`);
			yield* later(ada);
			expect(lines(ada)).toContain(`${nameOf(BEN)} is editing`);
			yield* go(ada, page);
			yield* later(ben);
			expect(lines(ben)).not.toContainEqual(expect.stringContaining('editing'));
		})
	));

test.each(['dialog', 'panel', 'page'] as const)(
	'the line stands once, in the header of a form that is set to a %s',
	(shape) =>
		run(
			Effect.gen(function* () {
				Object.assign(Repairs.update, { shape });
				const views = pagesWith({});
				const { url } = yield* startDemo(few);
				yield* open(url, ADA, form);
				const ben = yield* visit(url, { person: BEN, url: page, views });
				yield* ben.answered;
				yield* go(ben, form);
				yield* ben
					.expect(
						Locator.and(surface, Locator.attr('data-shape', shape === 'panel' ? 'docked' : shape))
					)
					.toExist();
				const editing = (where: Locator.Locator) =>
					ben.root.all(where).filter((node) => Locator.textOf(node).includes('editing'));
				expect(editing(spoken)).toHaveLength(1);
				expect(editing(Locator.inside(surface, spoken))).toHaveLength(1);
			})
		)
);

test('a person without the right to change a record is nobody who edits it', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const reception = set.persons.find(({ role }) => role === 'reception');
			const client = yield* clientOf(reception?.id ?? '');
			const id = set.rooms[0]?.id ?? '';
			const here = { _tag: 'Edits' as const, tab: 'one', resource: 'Rooms', id, hidden: false };
			yield* client.PilasterPulse({ desk: null, here });
			const ada = yield* open(url, ADA, `/rooms/${id}`);
			expect(lines(ada)).not.toContainEqual(expect.stringContaining('editing'));
			yield* Effect.flatMap(clientOf(BEN), (ben) => ben.PilasterPulse({ desk: null, here }));
			yield* later(ada);
			expect(lines(ada)).toContain(`${nameOf(BEN)} is editing`);
		})
	));

test('the page names three people and counts the others, and the form names one', () =>
	run(
		Effect.gen(function* () {
			const { url, clientOf } = yield* startDemo(few);
			const editors = set.persons.filter(({ id, role }) => id !== ADA && role === 'office');
			const five = editors.slice(0, 5);
			for (const { id } of five) {
				const client = yield* clientOf(id);
				yield* client.PilasterPulse({
					desk: null,
					here: { _tag: 'Edits', tab: 'one', ...at, hidden: false }
				});
			}
			const [one, two, three] = five.map(({ name }) => name).sort();
			const ada = yield* open(url, ADA, page);
			expect(lines(ada)).toEqual([`${one}, ${two}, ${three} and 2 others are editing`]);
			yield* go(ada, form);
			expect(lines(ada)).toContain(`${one} and 4 others are editing`);
		})
	));

test('a person reads that they edit the record in another tab', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const tab = yield* open(url, ADA, form);
			const own = 'You are editing this in another tab';
			const other = yield* open(url, ADA, page);
			expect(lines(other)).toEqual([own]);
			yield* go(other, form);
			expect(lines(other)).toContain(own);
			yield* go(other, page);
			yield* go(tab, page);
			expect(lines(tab)).toEqual(['']);
		})
	));

test('a reader sends no word about themselves, and an editor one for the form and one for its end', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, list);
			expect(wordsOf(session)).toEqual([]);
			yield* go(session, page);
			expect(wordsOf(session)).toEqual([{ _tag: 'Reads', ...at }]);
			for (let passed = 0; passed < 65; passed += 5) {
				yield* session.wait('5 seconds');
				yield* session.answered;
			}
			expect(wordsOf(session)).toEqual([
				{ _tag: 'Reads', ...at },
				{ _tag: 'Reads', ...at }
			]);
			yield* go(session, form);
			expect(wordsOf(session)).toMatchObject([{ _tag: 'Edits', ...at, hidden: false }]);
			yield* go(session, page);
			expect(wordsOf(session)).toMatchObject([
				{ _tag: 'Left', ...at },
				{ _tag: 'Reads', ...at }
			]);
			yield* go(session, form);
			yield* go(session, list);
			expect(wordsOf(session)).toMatchObject([{ _tag: 'Edits' }, { _tag: 'Left', ...at }]);
			yield* go(session, page);
			wordsOf(session);
			yield* go(session, list);
			yield* later(session, 4);
			expect(wordsOf(session)).toEqual([]);
		})
	));

test('a person who goes on to another record reads nobody of the first one there', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			yield* open(url, BEN, form);
			const session = yield* open(url, ADA, list);
			const slow = yield* session.delayNext('PilasterPulse');
			yield* session.follow(page);
			yield* session.until(slow.caught);
			const next = yield* session.delayNext('PilasterPulse');
			yield* session.follow(`/repairs/${second.id}`);
			yield* slow.release;
			yield* session.until(next.caught);
			expect(lines(session)).toEqual(['']);
			yield* next.release;
			yield* session.answered;
			expect(lines(session)).toEqual(['']);
			yield* go(session, page);
			expect(lines(session)).toEqual([`${nameOf(BEN)} is editing`]);
		})
	));

test('a person who comes back to a record within 25 seconds reads at once who edits it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			yield* open(url, BEN, form);
			const ada = yield* open(url, ADA, page);
			yield* go(ada, list);
			yield* ada.wait('5 seconds');
			yield* go(ada, page);
			expect(lines(ada)).toEqual([`${nameOf(BEN)} is editing`]);
		})
	));

test('a person who closes the form of another record over the page reads at once who edits the page', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const room = `/rooms/${first.roomId}`;
			yield* open(url, BEN, `${room}/edit`);
			const ada = yield* open(url, ADA, room);
			yield* ada.click(button('New repair'));
			yield* ada.answered;
			yield* ada.wait('5 seconds');
			yield* go(ada, room);
			expect(lines(ada)).toContain(`${nameOf(BEN)} is editing`);
		})
	));

test('an answer that comes after a person left the record names nobody on the next visit', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const ben = yield* open(url, BEN, form);
			const ada = yield* open(url, ADA, list);
			const slow = yield* ada.delayNext('PilasterPulse');
			yield* ada.follow(page);
			yield* ada.until(slow.caught);
			yield* ada.follow(list);
			yield* slow.release;
			yield* ada.answered;
			yield* go(ben, list);
			yield* later(ada, 20);
			const next = yield* ada.delayNext('PilasterPulse');
			yield* ada.follow(page);
			yield* ada.until(next.caught);
			expect(lines(ada)).toEqual(['']);
			yield* next.release;
			yield* ada.answered;
			expect(lines(ada)).toEqual(['']);
		})
	));

test('a tab that leaves while its first request is on the way says so after it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, list);
			const slow = yield* session.delayNext('PilasterPulse');
			yield* session.follow(form);
			yield* session.until(slow.caught);
			yield* session.follow(list);
			expect(wordsOf(session)).toMatchObject([{ _tag: 'Edits' }]);
			yield* slow.release;
			yield* session.answered;
			expect(wordsOf(session)).toMatchObject([{ _tag: 'Left' }]);
		})
	));

test('a hidden tab goes on once a minute with typed input, and rests without', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const typed = yield* open(url, ADA, form);
			yield* typed.type(title, 'A new title');
			const untouched = yield* open(url, BEN, form);
			for (const session of [typed, untouched]) {
				wordsOf(session);
				yield* session.setVisible(false);
				yield* session.answered;
			}
			expect(wordsOf(typed)).toMatchObject([{ _tag: 'Edits', hidden: true }]);
			for (const session of [typed, untouched]) yield* later(session, 20);
			const kept = wordsOf(typed);
			expect(kept).toHaveLength(10);
			for (const word of kept) expect(word).toMatchObject({ _tag: 'Edits', hidden: true });
			expect(wordsOf(untouched)).toEqual([]);
			for (const session of [typed, untouched]) {
				yield* session.setVisible(true);
				yield* session.answered;
				expect(wordsOf(session)).toMatchObject([{ _tag: 'Edits', hidden: false }]);
			}
		})
	));

test('a tab that closes says so, and one that comes back out of the browser cache is there again', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const ben = yield* open(url, BEN, page);
			const ada = yield* open(url, ADA, form);
			wordsOf(ada);
			yield* tell(ada, new Event('pagehide'));
			expect(wordsOf(ada)).toMatchObject([{ _tag: 'Left', ...at }]);
			yield* later(ben);
			expect(lines(ben)).toEqual(['']);
			yield* tell(ada, new Event('pageshow'));
			expect(wordsOf(ada)).toEqual([]);
			yield* tell(ada, Object.assign(new Event('pageshow'), { persisted: true }));
			expect(wordsOf(ada)).toMatchObject([{ _tag: 'Edits', ...at }]);
			yield* later(ben);
			expect(lines(ben)).toEqual([`${nameOf(ADA)} is editing`]);
			yield* tell(ben, new Event('pagehide'));
			expect(wordsOf(ben)).not.toContainEqual(expect.objectContaining({ _tag: 'Left' }));
		})
	));

test('a tab with typed input that closes says nothing after its last word', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, form);
			yield* session.type(title, 'A new title');
			wordsOf(session);
			yield* tell(session, new Event('pagehide'));
			yield* session.setVisible(false);
			yield* later(session, 2);
			expect(wordsOf(session)).toMatchObject([{ _tag: 'Left', ...at }]);
			yield* tell(session, Object.assign(new Event('pageshow'), { persisted: true }));
			yield* session.setVisible(true);
			yield* session.answered;
			expect(
				wordsOf(session)
					.filter((word) => word)
					.at(-1)
			).toMatchObject({ _tag: 'Edits', hidden: false });
		})
	));

test('a record whose resource knows nobody sends no word about itself and has no line', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, `/bookings/${few.bookings[0]?.id}`);
			yield* later(session, 2);
			expect(lines(session)).toEqual([]);
			yield* go(session, list);
			expect(wordsOf(session)).toEqual([]);
		})
	));

test('an archived record, which nobody can edit, has no line', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, `/repairs/${archived.id}`);
			expect(lines(session)).toEqual([]);
			session.inputs('PilasterPulse');
			yield* later(session, 2);
			expect(wordsOf(session)).toEqual([]);
		})
	));

test('a panel that shows nobody sends no word about an open record and has no line', () =>
	run(
		Effect.gen(function* () {
			Object.assign(DemoAdmin, { showsWhoIsHere: false });
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: page, views: pagesWith({}) });
			yield* session.answered;
			expect(lines(session)).toEqual([]);
			yield* go(session, form);
			yield* later(session, 2);
			yield* go(session, list);
			expect(wordsOf(session)).toEqual([]);
		})
	));

test('a tab that a person leaves for a moment goes on asking', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, page);
			yield* session.setVisible(false);
			yield* session.wait('5 seconds');
			yield* session.setVisible(true);
			yield* session.answered;
			yield* open(url, BEN, form);
			yield* later(session, 2);
			expect(lines(session)).toEqual([`${nameOf(BEN)} is editing`]);
		})
	));

test('a tab without a connection names the others for 75 seconds, and again once it is back', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			yield* open(url, BEN, form);
			const ada = yield* open(url, ADA, page);
			yield* ada.setOnline(false);
			yield* later(ada, 2);
			expect(lines(ada)).toEqual([`${nameOf(BEN)} is editing`]);
			yield* later(ada);
			expect(lines(ada)).toEqual(['']);
			yield* ada.setOnline(true);
			yield* ada.answered;
			expect(lines(ada)).toEqual([`${nameOf(BEN)} is editing`]);
		})
	));

test('a page whose session has ended names nobody after 75 seconds', () =>
	run(
		Effect.gen(function* () {
			const { url, endSessionsOf } = yield* startDemo(few);
			yield* open(url, BEN, form);
			const ada = yield* open(url, ADA, page);
			yield* endSessionsOf(ADA);
			for (let halfMinutes = 0; halfMinutes < 3; halfMinutes += 1) {
				expect(lines(ada)).toEqual([`${nameOf(BEN)} is editing`]);
				yield* ada.wait('30 seconds');
				yield* Effect.sleep('50 millis');
			}
			expect(lines(ada)).toEqual(['']);
		})
	));

test('a hidden tab with typed input falls silent when the person signs out in another tab', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const hidden = yield* open(url, ADA, form, signedIn);
			yield* hidden.type(title, 'A new title');
			yield* hidden.setVisible(false);
			yield* hidden.answered;
			yield* go(yield* open(url, ADA, list, signedIn), '/sign-out');
			expect(signedIn.has('session')).toBe(false);
			wordsOf(hidden);
			yield* later(hidden, 4);
			expect(wordsOf(hidden)).toEqual([]);
		})
	));

test('a hidden tab keeps the typed text for a person who signs out and in again in another tab', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const hidden = yield* open(url, ADA, form, signedIn);
			const session = signedIn.get('session') ?? '';
			yield* hidden.type(title, 'A new title');
			yield* hidden.setVisible(false);
			yield* hidden.answered;
			signedIn.delete('session');
			yield* later(hidden, 4);
			signedIn.set('session', session);
			yield* hidden.setVisible(true);
			yield* hidden.answered;
			yield* hidden.expect(title).toHaveValue('A new title');
		})
	));

test('a person who signs out from a record is gone from it at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			yield* go(yield* open(url, ADA, form), '/sign-out');
			expect(lines(yield* open(url, BEN, page))).toEqual(['']);
			expect(lines(yield* open(url, ADA, page))).toEqual(['']);
		})
	));

test('a request names the last answer about pins and views, so that the server sends them once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* open(url, ADA, page);
			const deskOf = Effect.map(
				session.cached(ReadPulse, { awaited: [], here: { ...at, edits: false } }),
				(pulse) => Option.getOrNull(AsyncResult.value(pulse))?.desk
			);
			const desk = yield* deskOf;
			expect(desk).toMatchObject({ revision: expect.any(String) });
			yield* later(session);
			expect(yield* deskOf).toEqual(desk);
			yield* go(session, list);
			expect(session.inputs('PilasterPulse').map((asked) => asked['desk'])).toEqual([
				null,
				desk?.revision,
				desk?.revision
			]);
		})
	));

test('a panel without notices, numbers and actions on many records asks who edits twice a minute, and a list asks nothing', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const alone = Layer.effect(
				PanelSource,
				Effect.map(PanelSource, (source) => ({
					...source,
					runs: undefined,
					mark: undefined,
					counted: undefined
				}))
			).pipe(Layer.provideMerge(DemoSources));
			const session = yield* visit(url, {
				person: ADA,
				url: list,
				views: pagesWith({}, alone as typeof DemoSources)
			});
			yield* session.answered;
			yield* later(session, 2);
			expect(session.inputs('PilasterPulse')).toEqual([]);
			yield* go(session, page);
			yield* open(url, BEN, form);
			for (let passed = 0; passed < 60; passed += 2) {
				yield* session.wait('2 seconds');
				yield* session.answered;
			}
			expect(lines(session)).toEqual([`${nameOf(BEN)} is editing`]);
			expect(session.inputs('PilasterPulse')).toHaveLength(3);
		})
	));

test('the button of the own actions stays while a record and its form open', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: list, changed: elsewhere });
			yield* session.answered;
			const opener = HtmlLocator.role('button', { name: 'Your actions, 1 of 1,204 done' });
			yield* session.expect(opener).toExist();
			for (const href of [page, form, page, list]) {
				const slow = yield* session.delayNext('PilasterPulse');
				yield* session.follow(href);
				yield* session.until(slow.caught);
				yield* session.expect(opener).toExist();
				yield* slow.release;
				yield* session.answered;
			}
		})
	));

test.each([
	['Plan', []],
	['New room', []],
	['Edit', [`Edits ${first.id}`]]
] as const)(
	'on a record, "%s" of the search counts as editing only when it is the form of this record',
	(found, edits) =>
		run(
			Effect.gen(function* () {
				const { url } = yield* startDemo(few);
				const session = yield* visit(url, { person: ADA, url: page, measured: true });
				yield* session.answered;
				yield* session.click(button('Search everything'));
				yield* session.answered;
				yield* session.type(HtmlLocator.role('combobox', { name: 'Search' }), found);
				const name = new RegExp(`^${found}`);
				const option = HtmlLocator.role('option', { name });
				const [link] = session.root.all(Locator.inside(option, Locator.tag('a')));
				if (link && 'attrs' in link) yield* session.follow(String(link.attrs?.['href']));
				else yield* session.click(option);
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('dialog', { name })).toExist();
				yield* later(session);
				const told = wordsOf(session).filter(({ _tag }) => _tag !== 'Reads');
				expect([...new Set(told.map(({ _tag, id }) => `${_tag} ${id}`))]).toEqual(edits);
				expect(lines(yield* open(url, BEN, page))).toEqual([
					edits.length > 0 ? `${nameOf(ADA)} is editing` : ''
				]);
			})
		)
);

test('a person who adds a repair on the page of a room is nobody who edits the room', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const room = `/rooms/${first.roomId}`;
			const session = yield* open(url, ADA, room);
			yield* session.click(button('New repair'));
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('dialog', { name: 'New repair' })).toExist();
			expect(session.root.all(Locator.tag('h1')).map(Locator.textOf)).toContain(
				roomNamed(first.roomId)
			);
			yield* later(session);
			expect(wordsOf(session).filter(({ _tag }) => _tag !== 'Reads')).toEqual([]);
			expect(lines(yield* open(url, BEN, room)).join('')).toBe('');
		})
	));

test('a page asks who edits twice a minute while a run works, and names them the whole time', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			yield* open(url, BEN, `/repairs/${far.id}/edit`);
			const session = yield* visit(url, {
				person: ADA,
				url: `${list}?internal=${!far.internal}`,
				changed: elsewhere
			});
			yield* session.answered;
			const choose = (where: Locator.Locator) =>
				Effect.andThen(session.click(where), session.answered);
			yield* choose(HtmlLocator.role('checkbox', { name: 'Select all rows' }));
			const { length } = set.repairs.filter(
				({ archived, internal }) => !archived && internal !== far.internal
			);
			yield* choose(button(`Actions for ${length} selected repairs`));
			const archive = `Archive ${length} repairs`;
			yield* choose(HtmlLocator.role('menuitem', { name: archive }));
			yield* choose(Locator.inside(surface, button(archive)));
			yield* go(session, `/repairs/${far.id}`);
			session.inputs('PilasterPulse');
			for (let passed = 0; passed < 60; passed += 2) {
				yield* session.wait('2 seconds');
				yield* session.answered;
				expect(lines(session)).toEqual([`${nameOf(BEN)} is editing`]);
			}
			const asked = session.inputs('PilasterPulse');
			expect(asked.length).toBeGreaterThanOrEqual(30);
			expect(asked.filter(({ here }) => here)).toHaveLength(2);
		})
	));
