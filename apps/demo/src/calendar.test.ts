import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { Bookings } from './bookings/Bookings.ts';
import { generateFixtures, type TeamBooking } from './fixtures.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';
import { openShifts } from './testing/shifts.ts';
import { closed, forReception } from './testing/yard.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const at = (day: number, hour: number, minute = 0) =>
	new Date(2027, 0, 4 + day, hour, minute).getTime();
const WEEK = '/shifts/calendar?view=week&day=2027-01-06';

type Yard = Effect.Success<typeof openShifts>;
type Session = Effect.Success<ReturnType<typeof visit>>;
type Shift = Parameters<Yard['client']['CreateShift']>[0];

const BAYS = [
	{ id: 'a', name: 'North', width: 4 },
	{ id: 'b', name: 'South', width: 6 }
];

const attr = (session: Session, where: Locator.Locator, name: string) =>
	session.root
		.all(where)
		.map((node) => ('attrs' in node ? node.attrs?.[name] : undefined))
		.map((value) => (value === undefined ? undefined : String(value)));
const ENTRY = Locator.attr('data-slot', 'calendar-entry');
const HANDLE = Locator.attr('data-slot', 'calendar-end');
const entries = (session: Session) => attr(session, ENTRY, 'aria-label');
const menu = HtmlLocator.role('navigation', { name: 'Menu' });
const link = (name: string) => Locator.inside(menu, HtmlLocator.role('link', { name }));

const yardWith = Effect.fn(function* (
	shifts: ReadonlyArray<Partial<Shift> & Pick<Shift, 'id' | 'start' | 'end'>>,
	{ bays = BAYS, rules = {} }: { bays?: typeof BAYS; rules?: Partial<typeof closed> } = {}
) {
	yield* Effect.acquireRelease(
		Effect.sync(() => void Object.assign(closed, rules)),
		() => Effect.sync(() => void Object.assign(closed, { bay: {}, shift: {} }))
	);
	const yard = yield* openShifts;
	const { client } = yard;
	const add = Effect.fn(function* (shift: (typeof shifts)[number]) {
		const { commits } = yield* client.CreateShift({
			task: shift.id,
			clientIds: [],
			bayId: 'a',
			state: 'agreed',
			cover: 'found',
			...shift
		});
		yield* client.ShiftDetails({ id: shift.id }, { atLeast: commits });
	});
	const build = Effect.fn(function* (bay: (typeof BAYS)[number]) {
		const { commits } = yield* client.CreateBay(bay);
		yield* client.BayDetails({ id: bay.id }, { atLeast: commits });
	});
	yield* Effect.forEach(bays, build);
	yield* Effect.forEach(shifts, add);
	return { ...yard, add, build };
});

const ticks = (session: Session) => {
	const boxes = HtmlLocator.role('checkbox');
	const labels = session.root
		.all(Locator.and(Locator.tag('label'), Locator.not(Locator.attr('for'))))
		.map(Locator.textOf);
	return attr(session, boxes, 'aria-checked').map(
		(state, index) => `${labels[index]}${state === 'true' ? ' x' : ''}`
	);
};
const heading = (session: Session) =>
	session.root.all(HtmlLocator.role('heading', { level: 1 })).map(Locator.textOf);
const address = (session: Session) => session.history.current().url;
const notes = (session: Session) =>
	session.root.all(HtmlLocator.role('status')).map(Locator.textOf);

const morning = { start: at(2, 9), end: at(2, 10) };

test('a person hears the name, the room, the days and the time of each entry', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* yardWith([
				{ id: 'Night', start: at(0, 22), end: at(1, 2) },
				{ id: 'Two days', start: at(2, 0), end: at(4, 0), bayId: 'b' },
				{ id: 'Short', start: at(3, 9), end: at(3, 9, 15), bayId: null, cover: 'open' },
				{ id: 'Dropped', ...morning, state: 'dropped' }
			]);
			const session = yield* open(WEEK);
			expect(heading(session)).toEqual(['January 2027']);
			expect(entries(session)).toEqual([
				'Two days, South, Wednesday, January 6 to Thursday, January 7, all day',
				'Night, North, Monday, January 4 to Tuesday, January 5, 10pm – 2am',
				'Night, North, Monday, January 4 to Tuesday, January 5, 10pm – 2am',
				'Short, No bay, Thursday, January 7, 9 – 9:15am, Open'
			]);
			expect(attr(session, ENTRY, 'data-outlined')).toEqual([undefined, undefined, undefined, '']);
			yield* session.click(button('Next week'));
			yield* session.answered;
			expect(entries(session)).toEqual([]);
			yield* session.click(button('Today'));
			yield* session.answered;
			expect(address(session)).toContain(`day=${new Date().getFullYear()}-`);
		})
	));

describe('what a person has no right to', () => {
	const forOne: typeof forReception = {
		hidden: ({ person, values }) => person.role === 'reception' && values?.id === 'Morning'
	};
	const RULES = {
		'the start': { shift: { start: forReception } },
		'the end': { shift: { end: forReception } },
		'the room': { shift: { bayId: forReception } },
		'the start of one record': { shift: { start: forOne } },
		'the room of one record': { shift: { bayId: forOne } },
		'a field that decides which entries show': { shift: { state: forReception } }
	};
	test.each(Object.entries(RULES))('a rule on %s closes the calendar for them', (_, rules) =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith([{ id: 'Morning', ...morning }], { rules });
				const allowed = yield* open(WEEK, 'office');
				yield* allowed.expect(link('Shift plan')).toExist();
				expect(entries(allowed)).toHaveLength(1);
				const refused = yield* open(WEEK, 'reception');
				yield* refused.expect(link('Shifts')).toExist();
				yield* refused.expect(link('Shift plan')).toBeAbsent();
				yield* refused.expect(Locator.text('This page does not exist.')).toExist();
				expect(entries(refused)).toEqual([]);
			})
		)
	);

	const locked: typeof forReception = { readOnly: ({ person }) => person.role === 'reception' };
	const lockedForOne: typeof forReception = {
		readOnly: ({ person, values }) => person.role === 'reception' && values?.id === 'Morning'
	};
	test.each([
		['the start', { start: locked }, [undefined, undefined]],
		['the end', { end: locked }, [undefined, undefined]],
		['the start of one record', { start: lockedForOne }, [undefined, 'anywhere']],
		['the room', { bayId: locked }, ['in time', 'in time']],
		['the room of one record', { bayId: lockedForOne }, ['in time', 'anywhere']]
	] as const)('a lock on %s holds the entry there', (_, shift, moves) =>
		run(
			Effect.gen(function* () {
				const later = { start: at(2, 14), end: at(2, 15) };
				const { open } = yield* yardWith(
					[
						{ id: 'Morning', ...morning },
						{ id: 'Noon', ...later }
					],
					{ rules: { shift } }
				);
				const allowed = yield* open(WEEK, 'office');
				expect(attr(allowed, ENTRY, 'data-moves')).toEqual(['anywhere', 'anywhere']);
				const bound = yield* open(WEEK, 'reception');
				expect(entries(bound)).toHaveLength(2);
				expect(attr(bound, ENTRY, 'data-moves')).toEqual(moves);
				expect(attr(bound, ENTRY, 'aria-describedby').map(Boolean)).toEqual(moves.map(Boolean));
				expect(bound.root.all(HANDLE)).toHaveLength(moves.filter(Boolean).length);
			})
		)
	);

	test('a rule on the mark takes the outline and its word away', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith([{ id: 'Morning', ...morning, cover: 'open' }], {
					rules: { shift: { cover: forReception } }
				});
				const said = 'Morning, North, Wednesday, January 6, 9 – 10am';
				expect(entries(yield* open(WEEK, 'office'))).toEqual([`${said}, Open`]);
				const session = yield* open(WEEK, 'reception');
				expect(entries(session)).toEqual([said]);
				expect(attr(session, ENTRY, 'data-outlined')).toEqual([undefined]);
			})
		));

	test('a rule on the name leaves the entry with the id of its record', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith([{ id: 's-1', task: 'Paint', ...morning }], {
					rules: { shift: { task: forReception } }
				});
				expect(entries(yield* open(WEEK, 'office'))[0]).toMatch(/^Paint, North/);
				const session = yield* open(WEEK, 'reception');
				expect(entries(session)[0]).toMatch(/^s-1, North/);
				yield* session.click(ENTRY);
				yield* session.settled;
				const [card = ''] = session.root.all(HtmlLocator.role('dialog')).map(Locator.textOf);
				expect(card).toContain('s-1');
				expect(card).not.toContain('Paint');
			})
		));

	test('a rule that looks at the record hides the field of this one in its card', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith(
					[
						{ id: 's-1', task: 'Paint', ...morning },
						{ id: 's-2', task: 'Sweep', start: at(3, 9), end: at(3, 10) }
					],
					{ rules: { shift: { task: { hidden: ({ values }) => values?.id === 's-1' } } } }
				);
				const session = yield* open(WEEK, 'reception');
				expect(entries(session).map((said) => said?.split(',')[0])).toEqual(['s-1', 'Sweep']);
				yield* session.click(HtmlLocator.role('button', { name: /^s-1/ }));
				yield* session.settled;
				const [card = ''] = session.root.all(HtmlLocator.role('dialog')).map(Locator.textOf);
				expect(card).toContain('North');
				expect(card).not.toContain('Paint');
			})
		));

	test('a person who may not read the rooms sees the rooms of the entries by their ids', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith([
					{ id: 'One', ...morning },
					{ id: 'Two', ...morning, bayId: 'b' },
					{ id: 'Three', ...morning, bayId: null }
				]);
				const session = yield* open(WEEK, 'member');
				expect(ticks(session)).toEqual(['a x', 'b x', 'No bay x']);
				expect(entries(session)).toHaveLength(3);
			})
		));
});

describe('a person who loses their right while the calendar is open', () => {
	const REFUSED = 'The server refuses the shifts of these days.';
	const openRuled = Effect.gen(function* () {
		const yard = yield* yardWith(
			[
				{ id: 'Morning', ...morning },
				{ id: 'Next', start: at(9, 9), end: at(9, 10) },
				{ id: 'Later', start: at(16, 9), end: at(16, 10) }
			],
			{ rules: { shift: { start: forReception } } }
		);
		yard.pulses.tellWho = false;
		const session = yield* yard.open(WEEK);
		const step = (name: 'Next week' | 'Previous week') =>
			Effect.andThen(session.click(button(name)), session.settled);
		return { ...yard, session, step };
	});
	const refusedNow = Effect.fn(function* ({ rank, session }: Effect.Success<typeof openRuled>) {
		yield* rank('office', 'reception');
		yield* session.wait('1 minute');
		yield* session.answered;
	});

	test('no entry stays, no card and no week that was read before', () =>
		run(
			Effect.gen(function* () {
				const yard = yield* openRuled;
				const { session, step, line } = yard;
				for (const name of ['Next week', 'Next week', 'Previous week', 'Previous week'] as const) {
					yield* step(name);
					yield* session.answered;
					expect(entries(session)).toHaveLength(1);
				}
				yield* session.click(ENTRY);
				yield* session.settled;
				yield* session.expect(HtmlLocator.role('dialog', { name: 'Morning' })).toExist();
				yield* refusedNow(yard);
				expect(entries(session)).toEqual([]);
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
				yield* session.expect(HtmlLocator.role('dialog')).toBeAbsent();
				yield* Latch.close(line);
				yield* step('Next week');
				expect(entries(session)).toEqual([]);
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
				yield* step('Next week');
				expect(entries(session)).toEqual([]);
				expect(notes(session)).toEqual(['Loading shifts...']);
				yield* Latch.open(line);
				yield* session.answered;
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
			})
		));

	test('after the refusal of one week the week before it is refused at once', () =>
		run(
			Effect.gen(function* () {
				const { session, step, rank, line } = yield* openRuled;
				yield* rank('office', 'reception');
				yield* step('Next week');
				yield* session.answered;
				expect(entries(session)).toHaveLength(1);
				yield* step('Next week');
				yield* session.answered;
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
				yield* Latch.close(line);
				yield* step('Previous week');
				expect(entries(session)).toEqual([]);
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
				yield* Latch.open(line);
			})
		));

	test('the page that knows of it closes the calendar, and opens it again with the right', () =>
		run(
			Effect.gen(function* () {
				const yard = yield* openRuled;
				const { session, rank, pulses } = yard;
				pulses.tellWho = true;
				yield* refusedNow(yard);
				yield* session.expect(Locator.text('This page does not exist.')).toExist();
				expect(entries(session)).toEqual([]);
				expect(address(session)).toContain(WEEK);
				yield* rank('office', 'office');
				yield* session.wait('1 minute');
				yield* session.answered;
				expect(entries(session)).toHaveLength(1);
			})
		));

	test('no entry shows while the calendar opens again', () =>
		run(
			Effect.gen(function* () {
				const yard = yield* openRuled;
				const { session } = yard;
				yield* refusedNow(yard);
				yield* session.follow('/shifts');
				yield* session.answered;
				const before = session.root.frames().length;
				yield* session.follow(WEEK);
				yield* session.answered;
				const frames = session.root.frames();
				expect(frames.slice(0, before).join()).toContain('Morning9 – 10am');
				expect(frames.slice(before).join()).not.toContain('Morning9 – 10am');
				expect(notes(session)).toEqual([REFUSED, REFUSED]);
			})
		));

	test('the entries are back with the right, and the card stays closed', () =>
		run(
			Effect.gen(function* () {
				const yard = yield* openRuled;
				const { session, rank } = yard;
				yield* session.click(ENTRY);
				yield* session.settled;
				yield* refusedNow(yard);
				yield* rank('office', 'office');
				yield* session.setVisible(false);
				yield* session.setVisible(true);
				yield* session.answered;
				expect(entries(session)).toHaveLength(1);
				expect(notes(session)).toEqual(['Week of Monday, January 4, 1 shift']);
				yield* session.expect(HtmlLocator.role('dialog')).toBeAbsent();
			})
		));
});

describe('the ticks of the rooms', () => {
	const three = [
		{ id: 'One', ...morning },
		{ id: 'Two', ...morning, bayId: 'b' },
		{ id: 'Three', ...morning, bayId: null }
	];
	const names = (session: Session) => entries(session).map((said) => said?.split(',')[0]);

	test('a person takes a room away and gets it back, and the address keeps it', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith(three);
				const session = yield* open(WEEK);
				expect(ticks(session)).toEqual(['North x', 'South x', 'No bay x']);
				yield* session.click(HtmlLocator.role('checkbox', { name: 'South' }));
				yield* session.answered;
				expect(ticks(session)).toEqual(['North x', 'South', 'No bay x']);
				expect(names(session).toSorted()).toEqual(['One', 'Three']);
				expect(address(session)).toContain('without=b');
				yield* session.click(button('Clear bays'));
				yield* session.answered;
				expect(names(session)).toEqual([]);
				expect(address(session)).toContain('bayId=none');
				yield* session.expect(HtmlLocator.role('status')).toExist();
				yield* session.click(HtmlLocator.role('checkbox', { name: 'No bay' }));
				yield* session.answered;
				expect(names(session)).toEqual(['Three']);
				const again = yield* open(address(session));
				expect(names(again)).toEqual(['Three']);
				yield* again.click(button('All bays'));
				yield* again.answered;
				expect(names(again)).toHaveLength(3);
				expect(address(again)).not.toMatch(/bayId|without/);
			})
		));

	test('a new room has its tick after a person took another away, and the next person has them all', () =>
		run(
			Effect.gen(function* () {
				const { open, build } = yield* yardWith(three.slice(0, 2));
				const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
				const first = yield* open(WEEK, 'office', { store });
				yield* first.click(HtmlLocator.role('checkbox', { name: 'South' }));
				yield* first.click(HtmlLocator.role('tab', { name: 'Month' }));
				yield* first.answered;
				yield* build({ id: 'c', name: 'East', width: 3 });
				const later = yield* open('/shifts/calendar', 'office', { store });
				expect(ticks(later).toSorted()).toEqual(['East x', 'North x', 'South']);
				expect(address(later)).toMatch(/view=month&day=\d{4}-\d\d-\d\d&without=b$/);
				const next = yield* open('/shifts/calendar', 'reception', { store });
				expect(ticks(next).toSorted()).toEqual(['East x', 'North x', 'South x']);
				expect(address(next)).toContain('view=week');
			})
		));

	test('a person who comes back to the calendar finds the room that a colleague added', () =>
		run(
			Effect.gen(function* () {
				const { open, build } = yield* yardWith(three);
				const session = yield* open(WEEK);
				expect(ticks(session)).toEqual(['North x', 'South x', 'No bay x']);
				yield* session.follow('/bays');
				yield* session.answered;
				yield* session.expect(HtmlLocator.role('checkbox', { name: 'North' })).toBeAbsent();
				yield* build({ id: 'c', name: 'East', width: 3 });
				yield* session.follow(WEEK);
				yield* session.answered;
				expect(ticks(session).toSorted()).toEqual(['East x', 'No bay x', 'North x', 'South x']);
			})
		));

	test('a room keeps its color from week to week, whichever rooms have entries', () =>
		run(
			Effect.gen(function* () {
				const { open } = yield* yardWith(
					[0, 7, 14, 21].flatMap((day, index) => [
						{ id: `South ${day}`, start: at(day, 9), end: at(day, 10), bayId: 'b' },
						...(index % 2 === 0
							? [{ id: `North ${day}`, start: at(day, 9), end: at(day, 10) }]
							: [])
					])
				);
				const session = yield* open(WEEK, 'member');
				const colors = new Set<string>();
				for (let week = 0; week < 4; week += 1) {
					const styles = attr(session, ENTRY, 'style');
					for (const [index, name] of names(session).entries())
						colors.add(`${name?.split(' ')[0]} ${/--calendar-\d/.exec(styles[index] ?? '')?.[0]}`);
					yield* session.click(button('Next week'));
					yield* session.answered;
				}
				expect(colors.size).toBe(2);
			})
		));

	test('a day with 35 rooms has a column for each, and a word finds one of them', () =>
		run(
			Effect.gen(function* () {
				const bays = Array.from({ length: 35 }, (_, index) => ({
					id: `bay-${index}`,
					name: `Bay ${String(index).padStart(2, '0')}`,
					width: index
				}));
				const { open } = yield* yardWith([{ id: 'Morning', ...morning, bayId: 'bay-34' }], {
					bays
				});
				const session = yield* open(WEEK.replace('week', 'day'));
				expect(ticks(session)).toHaveLength(35);
				const columns = session.root.all(Locator.attr('title', /^Bay \d\d$/)).map(Locator.textOf);
				expect(new Set(columns).size).toBe(35);
				yield* session.type(HtmlLocator.label('Find a bay'), 'bay 3');
				yield* session.wait('300 millis');
				yield* session.answered;
				expect(ticks(session)).toEqual([
					'Bay 30 x',
					'Bay 31 x',
					'Bay 32 x',
					'Bay 33 x',
					'Bay 34 x'
				]);
			})
		));
});

test('a person moves an entry in its form, and the next week has it at once', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* yardWith([{ id: 'Morning', ...morning }]);
			const session = yield* open(WEEK);
			yield* session.click(ENTRY);
			yield* session.settled;
			yield* session.click(button('Edit'));
			yield* session.answered;
			yield* session.type(HtmlLocator.label('End'), '2027-01-13T10:00');
			yield* session.type(HtmlLocator.label('Start'), '2027-01-13T09:00');
			yield* session.click(button('Save'));
			yield* session.answered;
			expect(entries(session)).toEqual([]);
			yield* session.click(button('Next week'));
			yield* session.settled;
			expect(entries(session)).toEqual(['Morning, North, Wednesday, January 13, 9 – 10am']);
		})
	));

test('the form of an entry tells two people that the other one edits it', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* yardWith([{ id: 'Morning', ...morning }]);
			const edit = Effect.fn(function* (role: 'office' | 'reception') {
				const session = yield* open(WEEK, role);
				yield* session.click(ENTRY);
				yield* session.settled;
				yield* session.click(button('Edit'));
				yield* session.answered;
				return session;
			});
			const told = (session: Session) => notes(session).filter((said) => said.includes('editing'));
			const arlo = yield* edit('office');
			const bea = yield* edit('reception');
			expect(told(bea)).toEqual(['Arlo Ashdown is editing']);
			yield* arlo.wait('30 seconds');
			yield* arlo.answered;
			expect(told(arlo)).toEqual(['Bea Birch is editing']);
		})
	));

describe('changes that another person makes', () => {
	test('the page reads again as soon as it is seen again', () =>
		run(
			Effect.gen(function* () {
				const { open, add } = yield* yardWith([{ id: 'Morning', ...morning }]);
				const session = yield* open(WEEK);
				yield* session.setVisible(false);
				yield* add({ id: 'Later', start: at(2, 14), end: at(2, 15) });
				yield* session.answered;
				expect(entries(session)).toHaveLength(1);
				yield* session.setVisible(true);
				yield* session.answered;
				expect(entries(session)).toHaveLength(2);
			})
		));

	test('a minute later the new entry shows, and the card of a removed one is closed', () =>
		run(
			Effect.gen(function* () {
				const { open, add, client } = yield* yardWith([{ id: 'Morning', ...morning }]);
				const session = yield* open(WEEK);
				yield* session.click(ENTRY);
				yield* session.settled;
				yield* session.expect(HtmlLocator.role('dialog', { name: 'Morning' })).toExist();
				yield* add({ id: 'Later', start: at(2, 14), end: at(2, 15) });
				const { commits } = yield* client.UpdateShift({
					id: 'Morning',
					revision: 1,
					changes: { state: 'dropped' }
				});
				yield* client.ShiftDetails({ id: 'Morning' }, { atLeast: commits });
				yield* session.wait('1 minute');
				yield* session.answered;
				expect(entries(session).map((said) => said?.split(',')[0])).toEqual(['Later']);
				yield* session.expect(HtmlLocator.role('dialog', { name: 'Morning' })).toBeAbsent();
			})
		));
});

describe('a record that somebody deletes for good', () => {
	const card = HtmlLocator.role('dialog', { name: 'Morning' });
	const removed = Effect.fn(function* (
		{ client }: Pick<Yard, 'client'>,
		{ archived = false }: { archived?: boolean } = {}
	) {
		if (!archived) yield* client.ArchiveShift({ id: 'Morning' });
		const { commits } = yield* client.DeleteShift({ id: 'Morning' });
		yield* client.ShiftDetails({ id: 'Morning' }, { atLeast: commits });
	});
	const opened = Effect.gen(function* () {
		const yard = yield* yardWith([{ id: 'Morning', ...morning }]);
		const session = yield* yard.open(WEEK);
		yield* session.click(ENTRY);
		yield* session.settled;
		yield* session.expect(card).toExist();
		return { ...yard, session };
	});

	test('its entry and its card go at the next read', () =>
		run(
			Effect.gen(function* () {
				const { session, client } = yield* opened;
				yield* removed({ client });
				yield* session.setVisible(false);
				yield* session.setVisible(true);
				yield* session.answered;
				expect(entries(session)).toEqual([]);
				yield* session.expect(card).toBeAbsent();
			})
		));

	test('an action of its open card says that it is gone, and the entry goes too', () =>
		run(
			Effect.gen(function* () {
				const { session, client } = yield* opened;
				yield* removed({ client });
				yield* session.click(button('Archive'));
				yield* session.answered;
				yield* session
					.expect(HtmlLocator.role('alert'))
					.toHaveText(/^Morning was not archived\s*This shift is gone\.$/);
				expect(entries(session)).toEqual([]);
				yield* session.expect(card).toBeAbsent();
			})
		));

	test('Undo of the card says that it is gone, and brings no entry back', () =>
		run(
			Effect.gen(function* () {
				const { session, client } = yield* opened;
				yield* session.click(button('Archive'));
				yield* session.answered;
				expect(entries(session)).toEqual([]);
				yield* removed({ client }, { archived: true });
				yield* session.click(button('Undo'));
				yield* session.answered;
				yield* session
					.expect(HtmlLocator.role('alert'))
					.toHaveText(/^Morning is not restored\s*This shift is gone\.$/);
				expect(entries(session)).toEqual([]);
			})
		));

	test('an entry takes its next name when the first one was deleted, and its bay says so', () =>
		run(
			Effect.gen(function* () {
				const { open, client, add } = yield* yardWith([]);
				yield* client.CreateClient({ id: 'ada', name: 'Ada Lane' });
				yield* client.CreateClient({ id: 'ben', name: 'Ben Moss' });
				yield* add({ id: 'Morning', clientIds: ['ada'], ...morning });
				yield* add({ id: 'Both', clientIds: ['ada', 'ben'], bayId: 'b', ...morning });
				const session = yield* open(WEEK);
				const when = 'Wednesday, January 6, 9 – 10am';
				expect(entries(session)).toEqual([
					`Ada Lane, Ben Moss, Both, South, ${when}`,
					`Ada Lane, Morning, North, ${when}`
				]);
				yield* client.ArchiveClient({ id: 'ada' });
				yield* client.ArchiveBay({ id: 'a' });
				yield* client.DeleteClient({ id: 'ada' });
				const { commits } = yield* client.DeleteBay({ id: 'a' });
				yield* client.BayDetails({ id: 'a' }, { atLeast: commits });
				yield* session.setVisible(false);
				yield* session.setVisible(true);
				yield* session.answered;
				expect(entries(session)).toEqual([
					`Ben Moss, Deleted, Both, South, ${when}`,
					`Morning, Deleted, ${when}`
				]);
				expect(ticks(session)).toEqual(['South x', 'Deleted x']);
				yield* session.click(
					Locator.and(ENTRY, Locator.attr('aria-label', `Morning, Deleted, ${when}`))
				);
				yield* session.settled;
				yield* session.expect(card).toExist();
				expect(session.root.all(HtmlLocator.role('definition')).map(Locator.textOf)).toEqual([
					'Wed, Jan 6, 9 – 10am',
					'Deleted',
					'Deleted',
					'Agreed'
				]);
			})
		));
});

describe('the bookings of the demo', () => {
	const { set } = Effect.runSync(generateFixtures(at(2, 12), 1000));
	const [template] = set.bookings as readonly [TeamBooking];
	const personIn = (role: string) => set.persons.find((person) => person.role === role)?.id ?? '';
	const [MEMBER, PORTER] = [personIn('member'), personIn('porter')];
	const [first, second] = set.rooms.filter(({ bookable }) => bookable);
	const closedRoom = set.rooms.find(({ bookable }) => !bookable);
	const JANUARY = '/bookings/calendar?view=week&day=2027-01-06';

	const openDemo = Effect.fn(function* (
		places: ReadonlyArray<Partial<TeamBooking> & Pick<TeamBooking, 'id' | 'start' | 'end'>>,
		{ url = JANUARY, ...options }: Parameters<typeof visit>[1] = {}
	) {
		const demo = yield* startDemo({
			...set,
			bookings: places
				.map((place): TeamBooking => ({
					...template,
					code: `BK-${place.id}`,
					roomId: first?.id ?? '',
					status: 'requested',
					revision: 1,
					...place
				}))
				.toSorted((a, b) => a.start - b.start)
		});
		const session = yield* visit(demo.url, { ...options, url });
		yield* session.answered;
		return { ...session, cut: demo.cut };
	});
	const many = (count: number, monday = 0, days = 7) =>
		Array.from({ length: count }, (_, index) => {
			const start = at(monday + (index % days), 6, Math.floor(index / days));
			return { id: `${monday}-${index}`, start, end: start + 3_600_000 };
		});

	const TOO_MANY =
		'Too many bookings for this week, so some are missing. Choose fewer rooms to see each of them.';

	test('a person without the right to edit finds no entry that moves, and no free time without the right to create', () =>
		run(
			Effect.gen(function* () {
				const free = (session: Session) => session.root.all(Locator.attr('data-free')).length;
				const mine = { start: at(1, 9), end: at(1, 11), personId: MEMBER };
				const seen = Effect.fn(function* (person: string) {
					const session = yield* openDemo([{ ...mine, id: '1' }], { person });
					return [attr(session, ENTRY, 'data-moves'), free(session)] as const;
				});
				expect(yield* seen('1')).toEqual([['anywhere'], 7]);
				expect(yield* seen(personIn('reception'))).toEqual([[undefined], 7]);
				const [[moves], places] = yield* seen(MEMBER);
				expect(moves).toBe('in time');
				expect(places).toBe(0);
			})
		));

	test('a week with too many bookings offers no free time', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openDemo(many(1001));
				expect(notes(session)).toContain(TOO_MANY);
				expect(session.root.all(Locator.attr('data-free'))).toHaveLength(0);
			})
		));

	test('a room that a person can no longer choose still shows with its bookings', () =>
		run(
			Effect.gen(function* () {
				const mine = { start: at(1, 9), end: at(1, 10), personId: MEMBER };
				const session = yield* openDemo(
					[
						{ ...mine, id: '1' },
						{ ...mine, id: '2', roomId: closedRoom?.id ?? '' },
						{ ...mine, id: '3', personId: '1' }
					],
					{ person: MEMBER }
				);
				expect(ticks(session).slice(0, -1)).not.toContain(`${closedRoom?.name} x`);
				expect(ticks(session).at(-1)).toBe(`${closedRoom?.name} x`);
				expect(entries(session).map((said) => said?.split(', ')[2])).toEqual([
					first?.name,
					closedRoom?.name
				]);
			})
		));

	test('a rule on the names of others leaves the next field as the name', () =>
		run(
			Effect.gen(function* () {
				const { access } = Bookings;
				yield* Effect.acquireRelease(
					Effect.sync(() =>
						Object.assign(Bookings, {
							access: {
								reason: {
									hidden: ({ values }: { readonly values?: TeamBooking }) =>
										values?.personId !== '10'
								}
							}
						})
					),
					() => Effect.sync(() => Object.assign(Bookings, { access }))
				);
				const time = { start: at(1, 9), end: at(1, 10), reason: 'A talk about pay' };
				const session = yield* openDemo(
					[
						{ ...time, id: '1', personId: '10' },
						{ ...time, id: '2', personId: '1', teamId: '2' }
					],
					{ person: '10' }
				);
				const team = set.teams.find(({ id }) => id === '2')?.name;
				expect(entries(session).map((said) => said?.split(', ')[0])).toEqual([
					'A talk about pay',
					team
				]);
			})
		));

	test('the next week is there before its answer, and the one after it is read ahead', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openDemo([...many(3), ...many(4, 7), ...many(5, 14)]);
				expect(entries(session)).toHaveLength(3);
				yield* session.hold(['BookingPage']);
				yield* session.click(button('Next week'));
				yield* session.settled;
				expect(entries(session)).toHaveLength(4);
				yield* session.answered;
				yield* session.hold(['BookingPage']);
				yield* session.click(button('Next week'));
				yield* session.settled;
				expect(entries(session)).toHaveLength(5);
			})
		));

	test('without a connection the entries stay, and the page says that they may be old', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openDemo([...many(3), ...many(4, 7)]);
				yield* session.cut;
				yield* session.wait('1 minute');
				yield* session.progressed;
				const old = 'The calendar may not be up to date. Trying again.';
				expect(entries(session)).toHaveLength(3);
				expect(notes(session)).toEqual(['Week of Monday, January 4, 3 bookings', old]);
				yield* session.click(button('Next week'));
				yield* session.settled;
				expect(entries(session)).toHaveLength(4);
			})
		));

	test('a week with too many bookings says so on each day, and one room of it is whole', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openDemo([
					...many(1060),
					{ id: 'long', start: at(0, 8), end: at(4, 18), roomId: second?.id ?? '' }
				]);
				expect(notes(session)).toContain(TOO_MANY);
				const days = attr(
					session,
					HtmlLocator.role('button', { name: /^Open \w+day/ }),
					'aria-label'
				);
				expect(days).toHaveLength(7);
				expect(days.every((day) => day?.endsWith('some are missing'))).toBe(true);
				yield* session.click(button('Clear rooms'));
				yield* session.answered;
				yield* session.click(HtmlLocator.role('checkbox', { name: second?.name ?? '' }));
				yield* session.answered;
				expect(notes(session)).not.toContain(TOO_MANY);
				expect(new Set(entries(session)).size).toBe(1);
			})
		));

	test('a month with 300 bookings in each week counts every one of them', () =>
		run(
			Effect.gen(function* () {
				const mondays = [0, 7, 14, 21];
				const session = yield* openDemo(
					mondays.flatMap((monday) => many(300, monday)),
					{ url: JANUARY.replace('week', 'month') }
				);
				const more = attr(session, HtmlLocator.role('button', { name: / more$/ }), 'aria-label');
				const behind = more.reduce(
					(sum, said) => sum + Number(/(\d+) more$/.exec(said ?? '')?.[1]),
					0
				);
				expect(entries(session).length + behind).toBe(1200);
				expect(notes(session)).toEqual(['January 2027, 1,200 bookings']);
			})
		));

	test('a person without the right to the list finds no calendar', () =>
		run(
			Effect.gen(function* () {
				const session = yield* openDemo(many(1), { person: PORTER });
				yield* session.expect(link('Calendar')).toBeAbsent();
				yield* session.expect(Locator.text('This page does not exist.')).toExist();
			})
		));
});
