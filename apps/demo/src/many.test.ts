import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { MayChangeRooms, MayOpenRooms } from './acting.ts';
import { generateFixtures } from './fixtures.ts';
import { Repairs } from './repairs/Repairs.ts';
import { button, surface, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: set.repairs.map((repair) => ({ ...repair, title: `${repair.title} ${repair.id}` }))
};
const active = few.repairs.filter(({ archived }) => !archived);
const [first] = active as [(typeof active)[number]];
const RECEPTION = '10';
const numbered = (count: number) =>
	Array.from({ length: count }, (_, index) => ({
		...first,
		id: `n${index}`,
		title: `Repair ${String(index).padStart(4, '0')}`,
		internal: false
	}));

const chosenIn = (input: unknown) => (input as { readonly chosen: unknown }).chosen;
const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const { right } = Repairs;
afterEach(() => void Object.assign(Object.getPrototypeOf(Repairs), { right }));

const shown = (text: string) => Locator.text(text, { exact: false });
const headBox = HtmlLocator.role('checkbox', { name: 'Select all rows' });
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const namesIn = (session: Session, options: { readonly checked?: boolean } = {}) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('checkbox', options)))
		.flatMap((node) =>
			'attrs' in node ? [String(node.attrs?.['aria-label']).slice('Select '.length)] : []
		);
const tickedIn = (session: Session) => namesIn(session, { checked: true });
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const boxOf = (name: string) => HtmlLocator.role('checkbox', { name: `Select ${name}` });
const tick = (session: Session, names: readonly string[]) =>
	Effect.forEach(names, (name) => press(session, boxOf(name)), { discard: true });
const tickPage = Effect.fn(function* (session: Session) {
	const names = namesIn(session);
	yield* press(session, boxOf(names[0] ?? ''));
	yield* session.clickWithShift(boxOf(names.at(-1) ?? ''));
	yield* session.answered;
});
const idsOf = (names: readonly string[]) =>
	names.map((name) => few.repairs.find(({ title }) => title === name)?.id);
const openList = Effect.fn(function* (url: string, path = '/repairs', person?: string) {
	const session = yield* visit(url, { url: path, ...(person !== undefined && { person }) });
	yield* session.answered;
	return session;
});
const ask = (session: Session, count: string, name: string) =>
	Effect.andThen(press(session, button(`Actions for ${count}`)), press(session, item(name)));
const start = (session: Session, name: string) =>
	Effect.andThen(session.wait('1 second'), press(session, Locator.inside(surface, button(name))));
const eventually = (session: Session, isTrue: () => boolean) =>
	Effect.gen(function* () {
		for (let left = 40; left > 0 && !isTrue(); left -= 1) {
			yield* Effect.sleep('250 millis');
			yield* session.wait('2 seconds');
			yield* session.answered;
		}
		expect(isTrue()).toBe(true);
	});

test('one action runs on the repairs that a person ticked on two pages', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url);
			yield* session.expect(button('Actions for 1 selected repair')).toBeAbsent();
			const three = namesIn(session).slice(0, 3);
			yield* tick(session, three);
			yield* press(session, button('Go to next page'));
			const second = namesIn(session).slice(4, 6);
			yield* tick(session, second);
			yield* session.expect(shown(`5 of ${active.length} repairs selected`)).toExist();
			yield* ask(session, '5 selected repairs', 'Archive 5 repairs');
			yield* session.expect(Locator.inside(surface, shown('5 selected repairs'))).toExist();
			const names = `${three.join(', ')} and 2 more`;
			yield* session.expect(Locator.inside(surface, shown(names))).toExist();
			yield* start(session, 'Archive 5 repairs');
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('ArchiveRepairOnMany')).toMatchObject([
				{ chosen: { ids: idsOf([...three, ...second]) } }
			]);
			yield* eventually(session, () => session.root.all(shown('79 repairs')).length > 0);
			expect(tickedIn(session)).toEqual([]);
			expect(namesIn(session)).not.toContain(second[0]);
		})
	));

test('an action on everything takes the filter, and the repairs it left out stay selected', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url, '/repairs?internal=false');
			const open = active.filter(({ internal }) => !internal);
			const unpriced = open.filter(({ cost }) => cost === null);
			const everybody = `${open.length} of ${open.length} repairs selected`;
			yield* press(session, headBox);
			yield* session.expect(shown(everybody)).toExist();
			expect(tickedIn(session)).toEqual(namesIn(session));
			yield* press(session, button('Go to next page'));
			expect(tickedIn(session)).toEqual(namesIn(session));

			const title = `Plan ${open.length} repairs`;
			yield* ask(session, `${open.length} selected repairs`, title);
			yield* start(session, title);
			yield* session.expect(shown('Enter a due on.')).toExist();
			yield* session.type(HtmlLocator.label('Due on'), '2027-03-01');
			yield* start(session, title);
			yield* session.expect(surface).toBeAbsent();
			const [planned] = session.inputs('PlanRepairOnMany');
			expect(planned).toMatchObject({ due: '2027-03-01' });
			expect(chosenIn(planned)).toEqual({ search: '', filters: { internal: [false] } });

			const rest = `${unpriced.length} of ${open.length} repairs selected`;
			yield* eventually(session, () => session.root.all(shown(rest)).length > 0);
			expect(session.rows().filter((row) => row.includes('Mar 1, 2027'))).not.toEqual([]);
			yield* ask(session, `${unpriced.length} selected repairs`, `Plan ${unpriced.length} repairs`);
			const [one = ''] = unpriced.map(({ title }) => title).toSorted();
			expect(one).not.toBe('');
			yield* session
				.expect(Locator.inside(surface, shown(` and ${unpriced.length - 3} more`)))
				.toExist();
		})
	));

test('repairs that a person takes out of everything stay as they are', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url, '/repairs?internal=false');
			const { length } = active.filter(({ internal }) => !internal);
			yield* press(session, headBox);
			const two = namesIn(session).slice(0, 2);
			yield* tick(session, two);
			expect(tickedIn(session)).toEqual(namesIn(session).slice(2));
			yield* press(session, button('Go to next page'));
			const out = [...two, ...namesIn(session).slice(0, 1)];
			yield* tick(session, out.slice(2));
			const left = length - 3;
			yield* session.expect(shown(`${left} of ${length} repairs selected`)).toExist();
			yield* session.expect(headBox).toHaveAttribute('aria-checked', 'mixed');
			yield* ask(session, `${left} selected repairs`, `Archive ${left} repairs`);
			yield* session.expect(Locator.inside(surface, shown(`${left} selected repairs`))).toExist();
			yield* session.expect(Locator.inside(surface, shown(out[2] ?? ''))).toBeAbsent();
			yield* start(session, `Archive ${left} repairs`);
			expect(session.inputs('ArchiveRepairOnMany').map(chosenIn)).toEqual([
				{ search: '', filters: { internal: [false] }, except: idsOf(out) }
			]);
			yield* session.follow('/repairs?internal=false');
			yield* eventually(session, () => session.rows().length === 3);
			expect(namesIn(session).toSorted()).toEqual(out.toSorted());
			expect(tickedIn(session)).toEqual([]);
		})
	));

test('a repair taken out of everything stays out after a new title moved it to another page', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({ ...few, repairs: numbered(60) });
			const session = yield* openList(demo.url, '/repairs?sort=title.asc');
			yield* press(session, headBox);
			yield* tick(session, ['Repair 0000']);
			yield* demo.client.UpdateRepair({ id: 'n0', revision: 1, changes: { title: 'Repair 9999' } });
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* eventually(session, () => !namesIn(session).includes('Repair 0000'));
			expect(tickedIn(session)).toEqual(namesIn(session));
			yield* session.expect(shown('59 of 60 repairs selected')).toExist();
			yield* ask(session, '59 selected repairs', 'Archive 59 repairs');
			yield* start(session, 'Archive 59 repairs');
			expect(session.inputs('ArchiveRepairOnMany').map(chosenIn)).toEqual([
				{ search: '', filters: {}, except: ['n0'] }
			]);
		})
	));

test.each([
	['ticks', false, '2 of 60', '7 of 60'],
	['takes out', true, '58 of 60', '53 of 60']
])('Shift on the next page %s this row alone, says so and starts there', (_, all, two, seven) =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({ ...few, repairs: numbered(60) });
			const session = yield* openList(demo.url, '/repairs?sort=title.asc');
			const told = Locator.inside(
				HtmlLocator.role('status'),
				shown('Took this row alone. The first one is no longer loaded, so Shift starts here.')
			);
			const withShift = (name: string) =>
				Effect.andThen(session.clickWithShift(boxOf(name)), session.answered);
			if (all) yield* press(session, headBox);
			yield* tick(session, ['Repair 0020']);
			yield* press(session, button('Go to next page'));
			yield* session.expect(told).toBeAbsent();
			yield* withShift('Repair 0030');
			yield* session.expect(told).toExist();
			expect(tickedIn(session)).toEqual(
				namesIn(session).filter((name) => (name === 'Repair 0030') !== all)
			);
			yield* session.expect(button(`Actions for ${two.split(' ')[0]} selected repairs`)).toExist();
			yield* withShift('Repair 0035');
			yield* session.expect(told).toBeAbsent();
			yield* session.expect(shown(`${seven} repairs selected`)).toExist();
		})
	)
);

test('the box in the head and Ctrl A take everything, or nothing once a row is ticked', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url);
			const pressAll = Effect.andThen(
				session.keydown(headBox, 'a', { ctrl: true }),
				session.answered
			);
			for (const pressed of [press(session, headBox), pressAll]) {
				yield* tick(session, namesIn(session).slice(3, 4));
				yield* session.expect(headBox).toHaveAttribute('aria-checked', 'mixed');
				yield* pressed;
				yield* session.expect(headBox).toHaveAttribute('aria-checked', 'false');
				expect(tickedIn(session)).toEqual([]);
				yield* pressed;
				yield* session.expect(headBox).toHaveAttribute('aria-checked', 'true');
				yield* session
					.expect(shown(`${active.length} of ${active.length} repairs selected`))
					.toExist();
				yield* pressed;
				expect(tickedIn(session)).toEqual([]);
			}
		})
	));

test('a repair that comes in after a person took each row out of everything has an empty box', () =>
	run(
		Effect.gen(function* () {
			const twins = [false, true].map((archived, index) => ({
				...first,
				id: `twin${index}`,
				title: `Twin ${index}`,
				partIds: [],
				archived
			}));
			const demo = yield* startDemo({ ...few, repairs: [...few.repairs, ...twins] });
			const session = yield* openList(demo.url, '/repairs?search=Twin');
			yield* press(session, headBox);
			yield* tick(session, ['Twin 0']);
			yield* session.expect(headBox).toHaveAttribute('aria-checked', 'false');
			yield* session.expect(HtmlLocator.role('button', { name: /selected/ })).toBeAbsent();
			yield* demo.client.RestoreRepair({ id: 'twin1' });
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* eventually(session, () => namesIn(session).length === 2);
			expect(tickedIn(session)).toEqual([]);
			yield* session.expect(headBox).toHaveAttribute('aria-checked', 'false');
		})
	));

test('a repair that did not take part keeps its box, and a repair that is done loses it', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url, '/repairs?search=1');
			const listed = namesIn(session).map(
				(name) => active.find(({ title }) => title === name) ?? first
			);
			const [priced] = listed.filter(({ cost }) => cost !== null);
			const [unpriced] = listed.filter(({ cost }) => cost === null);
			const names = [priced?.title ?? '', unpriced?.title ?? ''];
			yield* tick(session, names);
			yield* ask(session, '2 selected repairs', 'Plan 2 repairs');
			yield* session.type(HtmlLocator.label('Due on'), '2027-03-01');
			yield* start(session, 'Plan 2 repairs');
			yield* eventually(session, () => tickedIn(session).length === 1);
			expect(tickedIn(session)).toEqual([unpriced?.title]);
		})
	));

test('only a person with the rights to list, to open and to act gets boxes', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const boxes = HtmlLocator.role('checkbox');
			const office = yield* openList(demo.url, '/rooms');
			yield* office.expect(headBox).toExist();
			const reception = yield* openList(demo.url, '/rooms', RECEPTION);
			yield* reception.expect(boxes).toBeAbsent();
			yield* reception.follow('/repairs');
			yield* reception.answered;
			yield* tick(reception, namesIn(reception).slice(0, 1));
			yield* press(reception, button('Actions for 1 selected repair'));
			expect(reception.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf)).toEqual([
				'Archive 1 repair'
			]);
			Object.assign(Object.getPrototypeOf(Repairs), {
				right: { list: MayOpenRooms, record: MayChangeRooms }
			});
			const lister = yield* openList(demo.url, '/repairs', RECEPTION);
			yield* lister.expect(shown('You do not have the right to see repairs.')).toExist();
			yield* lister.expect(boxes).toBeAbsent();
		})
	));

test('the selection survives another page and order, and a new search or filter clears it', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url);
			const count = (ticked: number) => shown(`${ticked} of ${active.length} repairs selected`);
			const names = namesIn(session).slice(0, 2);
			yield* tick(session, names);
			yield* press(session, button('Go to next page'));
			yield* session.expect(count(2)).toExist();
			yield* press(session, button('Title'));
			yield* session.expect(count(2)).toExist();
			yield* session.type(HtmlLocator.label('Search active repairs'), names[0] ?? '');
			yield* session.wait('300 millis');
			yield* session.answered;
			expect(namesIn(session)).toContain(names[0]);
			expect(namesIn(session)).not.toContain(names[1]);
			expect(tickedIn(session)).toEqual([]);
			yield* tick(session, names.slice(0, 1));
			yield* session.follow('/repairs?internal=false');
			yield* session.answered;
			expect(tickedIn(session)).toEqual([]);
			yield* session.expect(HtmlLocator.role('button', { name: /selected/ })).toBeAbsent();

			yield* press(session, headBox);
			yield* session.follow('/repairs?internal=true');
			yield* session.answered;
			expect(namesIn(session)).not.toEqual([]);
			expect(tickedIn(session)).toEqual([]);
		})
	));

test('a ticked repair that another person archives leaves the selection', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url);
			const names = namesIn(session).slice(0, 3);
			yield* tick(session, names);
			const [archived = '', ...left] = names;
			yield* demo.client.ArchiveRepair({ id: idsOf([archived])[0] ?? '' });
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.answered;
			yield* eventually(session, () => tickedIn(session).length === 2);
			expect(tickedIn(session)).toEqual(left);
			yield* session.expect(shown(`2 of ${active.length - 1} repairs selected`)).toExist();
		})
	));

test.each([
	['ticked repairs, and the next box', false, '1,000'],
	['repairs taken out of everything, and the next box', true, '204']
])('an action takes a thousand %s says what to do instead', (_, everything, selected) =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({ ...few, repairs: numbered(1204) });
			const session = yield* openList(demo.url, '/repairs?page_size=100&sort=title.asc');
			if (everything) yield* press(session, headBox);
			for (let page = 1; page <= 10; page += 1) {
				yield* tickPage(session);
				yield* press(session, button('Go to next page'));
			}
			const [next = ''] = namesIn(session);
			yield* tick(session, [next]);
			const told = shown('An action takes up to 1,000 ticked rows, or all but 1,000.');
			yield* session.expect(told).toExist();
			expect(tickedIn(session)).toEqual(everything ? namesIn(session) : []);
			yield* session.expect(button(`Actions for ${selected} selected repairs`)).toExist();
			yield* press(session, headBox);
			yield* session.expect(told).toBeAbsent();
			yield* press(session, headBox);
			yield* session.expect(shown('1,204 of 1,204 repairs selected')).toExist();
		})
	)
);

test('a start whose answer got lost is sent again as the same run', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const session = yield* openList(demo.url);
			yield* tick(session, namesIn(session).slice(0, 2));
			yield* demo.dropReplyTo('ArchiveRepairOnMany');
			yield* session.click(button('Actions for 2 selected repairs'));
			yield* press(session, item('Archive 2 repairs'));
			yield* session.wait('1 second');
			yield* session.click(Locator.inside(surface, button('Archive 2 repairs')));
			yield* session.progressed;
			yield* session.wait('1 second');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			const [id, ...resent] = session.commandIds('ArchiveRepairOnMany');
			expect(resent).toEqual([id]);
			const { runs } = yield* demo.client.PilasterPulse({ desk: null });
			expect(runs.map(({ id }) => id)).toEqual([id]);
		})
	));

test('the list on the page of a room selects within this room', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(few);
			const count = new Map<string, number>();
			for (const { roomId } of active) count.set(roomId, (count.get(roomId) ?? 0) + 1);
			const [room = '', own = 0] = [...count].find(([, many]) => many > 1) ?? [];
			const session = yield* openList(demo.url, `/rooms/${room}`);
			yield* press(session, headBox);
			yield* ask(session, `${own} selected repairs`, `Archive ${own} repairs`);
			yield* start(session, `Archive ${own} repairs`);
			expect(session.inputs('ArchiveRepairOnMany')).toMatchObject([
				{ chosen: { search: '', filters: { roomId: [room] } } }
			]);
			yield* eventually(session, () => namesIn(session).length === 0);
		})
	));
