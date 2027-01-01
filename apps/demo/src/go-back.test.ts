import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { entriesChange } from '#repo/core/internal';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { picker, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import { startDemo } from './testing/server.ts';
import {
	BACKDROP,
	FIRST,
	LAMP,
	openHouse,
	PEOPLE,
	RING,
	STAND,
	type Role
} from './testing/studio.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type House = Effect.Success<typeof openHouse>;

const back = HtmlLocator.role('button', { name: /^Go back to this/ });
const backAt = (nth: number) =>
	Locator.make(`button ${nth} back`, (root) => back.all(root).slice(nth, nth + 1));
const line = (title: string) => within(HtmlLocator.role('group', { name: title }));
const box = (title: string) => within(HtmlLocator.role('checkbox', { name: title }));
const field = (title: string) => Locator.inside(line(title), Locator.tag('input'));
const send = within(HtmlLocator.role('button', { name: /^Bring back/ }));
const words = within(HtmlLocator.role('status'));

const open = Effect.fn(function* ({ views }: House, role: Role = 'office', url = '/studios/s') {
	const session = yield* visit('', {
		url,
		person: PEOPLE[role].id,
		views,
		measured: true
	});
	yield* session.answered;
	const texts = (at: Locator.Locator) => session.root.all(at).map(Locator.textOf);
	const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	return {
		...session,
		texts,
		press,
		goBack: (nth = 0) => press(backAt(nth)),
		submit: () => press(within(HtmlLocator.role('button', { name: /^Bring back/ }))),
		label: () => texts(within(HtmlLocator.role('button', { name: /^Bring back/ })))[0],
		says: () => texts(words).join(' ')
	};
});

const valuesOf = ({ found }: House) => Effect.map(found(), ({ record }) => record);

const changed = Effect.gen(function* () {
	const house = yield* openHouse;
	yield* house.add();
	yield* house.change({
		capacity: 4,
		locationId: 'terrace',
		extras: partsChange(FIRST.extras, [LAMP, RING])
	});
	yield* house.change({ priceFactor: 1.5, longest: 480 }, 'reception');
	return house;
});

test('a person brings back what several people changed, with one press and one entry', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.expect(back).toHaveCount(2);
			yield* session.goBack(1);
			yield* session.expect(surface).toExist();
			yield* session
				.expect(within(HtmlLocator.role('heading', { name: /^Go back to .+\?$/ })))
				.toExist();
			yield* session.expect(line('Capacity')).toHaveText(/Today: 4.*: 12$/);
			yield* session.expect(line('Extras')).toHaveText(/Ring light.*White backdrop$/s);
			yield* session.expect(line('Location')).toHaveText(/Ember Terrace.*Amber Corridor$/);
			yield* session.expect(line('Name')).toBeAbsent();
			expect(session.label()).toBe('Bring back 5 values');
			expect(session.says()).toBe('');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Amber Studio saved')).toExist();
			expect(yield* valuesOf(house)).toMatchObject({
				capacity: 12,
				priceFactor: 1.25,
				longest: 180,
				locationId: 'corridor',
				extras: [LAMP, BACKDROP]
			});
			const { history } = yield* house.found();
			expect(history).toHaveLength(4);
			yield* session.expect(back).toHaveCount(3);
		})
	));

test('a value without its tick stays, and the button counts the others', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(box('Price factor'));
			expect(session.label()).toBe('Bring back 4 values');
			expect(session.says()).toBe('Price factor will stay 1.5.');
			yield* session.click(box('Capacity'));
			expect(session.says()).toBe('2 values will stay as they are today.');
			yield* session.click(box('All values'));
			expect(session.label()).toBe('Bring back 5 values');
			yield* session.click(box('All values'));
			expect(session.label()).toBe('Bring back 0 values');
			yield* session.expect(send).toHaveAttribute('aria-disabled', 'true');
			yield* session.click(box('Price factor'));
			expect(session.label()).toBe('Bring back 1 value');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({
				capacity: 4,
				priceFactor: 1.25,
				longest: 480
			});
		})
	));

test('a person corrects one value and takes the correction back', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(button('Correct capacity'));
			yield* session.expect(field('Capacity')).toHaveValue('12');
			yield* session.type(field('Capacity'), '10');
			expect(session.says()).toBe('Capacity will become 10.');
			yield* session.click(within(HtmlLocator.role('button', { name: /^Use the value of/ })));
			yield* session.expect(field('Capacity')).toHaveValue('12');
			expect(session.says()).toBe('');
			yield* session.type(field('Capacity'), '9');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 9, priceFactor: 1.25 });
		})
	));

test('a person chooses another record than that of the day', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.press(button('Correct location'));
			yield* session.click(picker('Location'));
			yield* session.press(HtmlLocator.role('option', { name: 'Slate Hall' }));
			expect(session.says()).toBe('Location will become Slate Hall.');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ locationId: 'hall', capacity: 12 });
			yield* session.expect(HtmlLocator.role('link', { name: 'Slate Hall' })).toExist();
		})
	));

test('a person keeps an extra of today and leaves out one of that day', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(button('Correct extras'));
			yield* session.expect(box('Ring light')).toHaveAttribute('aria-checked', 'false');
			yield* session.click(box('Ring light'));
			expect(session.says()).toBe('Ring light will stay too.');
			yield* session.click(box('White backdrop'));
			expect(session.says()).toBe('2 extras will differ from that day.');
			yield* session.submit();
			expect((yield* valuesOf(house)).extras).toEqual([LAMP, RING]);
		})
	));

test('a refused value stays, says why, and the next press goes on without it', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, priceFactor: 1.5 });
			yield* house.change({ kind: 'photo' });
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.click(box('Kind'));
			yield* session.submit();
			yield* session
				.expect(Locator.inside(line('Capacity'), HtmlLocator.role('alert')))
				.toHaveText('A photo studio holds at most 10 people.');
			yield* session.expect(field('Capacity')).toHaveValue('12');
			yield* session.expect(field('Capacity')).toHaveAttribute('aria-invalid', 'true');
			expect(session.label()).toBe('Bring back 1 value');
			expect(session.says()).toBe(
				'Nothing changed yet. Capacity will stay 4 unless you correct it. Kind will stay Photo studio.'
			);
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 4, priceFactor: 1.5 });
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 4, priceFactor: 1.25 });
		})
	));

test('a refusal about a value that stays stands above the list', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ kind: 'photo', capacity: 8 });
			yield* house.change({ kind: 'meeting', capacity: 40, priceFactor: 1.5 });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.click(box('Capacity'));
			yield* session.submit();
			yield* session
				.expect(within(HtmlLocator.role('alert')))
				.toHaveText(/^Nothing changed yet.*A photo studio holds at most 10 people\.$/s);
			expect(yield* valuesOf(house)).toMatchObject({ kind: 'meeting', priceFactor: 1.5 });
			yield* session.click(box('Capacity'));
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({
				kind: 'photo',
				capacity: 8,
				priceFactor: 1.25
			});
		})
	));

test('a refused value that a person corrects comes along', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, priceFactor: 1.5, kind: 'photo' });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.click(box('Kind'));
			yield* session.submit();
			yield* session.type(field('Capacity'), '10');
			expect(session.label()).toBe('Bring back 2 values');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 10, priceFactor: 1.25 });
		})
	));

const LOST = [
	['archived', 'Amber Corridor is archived now.'],
	['deleted', 'The earlier one is deleted now.']
] as const;

test.each(LOST)('the value of today stays when the earlier record is %s', (how, told) =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			let { commits } = yield* house.client.ArchiveCorridor({ id: 'corridor' });
			if (how === 'deleted') {
				yield* house.client.CorridorDetails({ id: 'corridor' }, { atLeast: commits });
				({ commits } = yield* house.client.DeleteCorridor({ id: 'corridor' }));
			}
			yield* house.found({ atLeast: commits });
			const session = yield* open(house);
			yield* session.goBack(1);
			expect(session.texts(line('Location')).join()).toMatch(
				new RegExp(`Ember Terrace will stay\\. ${told}$`)
			);
			yield* session.expect(box('Location')).toBeAbsent();
			expect(session.label()).toBe('Bring back 4 values');
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 12, locationId: 'terrace' });
		})
	)
);

test('a person reads that a hidden value stays, the same whether it changed or not', () =>
	run(
		Effect.gen(function* () {
			const told = (coins: number) =>
				Effect.scoped(
					Effect.gen(function* () {
						const house = yield* openHouse;
						yield* house.add();
						yield* house.change({ capacity: 4, coins, status: 'closed' });
						const session = yield* open(house, 'reception');
						yield* session.goBack();
						return session.texts(surface).join();
					})
				);
			const [same, other] = [yield* told(40), yield* told(99)];
			expect(same).toContain('Coins per hour and Status will stay as they are today.');
			expect(other).toBe(same);
		})
	));

test('values of two people merge, and a value that both changed asks', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor'] });
			yield* house.change({
				capacity: 4,
				priceFactor: 1.5,
				nearIds: { added: ['terrace'], removed: ['corridor'] },
				extras: partsChange(FIRST.extras, [LAMP, RING])
			});
			const session = yield* open(house);
			yield* session.goBack();
			const theirs = {
				capacity: 7,
				notes: 'Mind the step.',
				nearIds: { added: ['hall'], removed: [] },
				extras: partsChange([LAMP, RING], [{ ...LAMP, coins: 9 }, RING, STAND])
			};
			yield* house.change(theirs, 'reception');
			yield* session.submit();
			yield* session.expect(line('Capacity')).toHaveText(/Bea Birch changed it to 7/);
			yield* session.expect(line('Notes')).toBeAbsent();
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 7, priceFactor: 1.5 });
			yield* session.expect(line('Nearby')).toHaveText(/Bea Birch changed it\./);
			yield* session.click(HtmlLocator.role('button', { name: 'Keep yours for nearby' }));
			yield* session.click(HtmlLocator.role('button', { name: 'Use 7 for capacity' }));
			expect(session.says()).toBe('Capacity will stay 7. 2 extras will differ from that day.');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			const { nearIds, extras, ...record } = yield* valuesOf(house);
			expect(record).toMatchObject({ capacity: 7, priceFactor: 1.25, notes: 'Mind the step.' });
			expect(nearIds?.toSorted()).toEqual(['corridor', 'hall']);
			expect(Object.fromEntries((extras ?? []).map(({ name, coins }) => [name, coins]))).toEqual({
				'Softbox lamp': 9,
				'White backdrop': 3,
				Tripod: 5
			});
		})
	));

test('a record that somebody added to a list stays after two questions in a row', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor'] });
			yield* house.change({
				capacity: 4,
				nearIds: { added: ['terrace'], removed: ['corridor'] }
			});
			const session = yield* open(house);
			yield* session.goBack();
			const hall = { added: ['hall'], removed: [] };
			yield* house.change({ capacity: 7, nearIds: hall }, 'reception');
			yield* session.submit();
			yield* session.click(HtmlLocator.role('button', { name: 'Keep yours for nearby' }));
			yield* session.click(HtmlLocator.role('button', { name: 'Keep 12 for capacity' }));
			yield* house.change({ capacity: 8 }, 'reception');
			yield* session.submit();
			yield* session.click(HtmlLocator.role('button', { name: 'Keep 12 for capacity' }));
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			const { capacity, nearIds } = yield* valuesOf(house);
			expect(capacity).toBe(12);
			expect(nearIds?.toSorted()).toEqual(['corridor', 'hall']);
		})
	));

const ticked = (title: string) => Locator.and(box(title), Locator.attr('aria-checked', 'true'));
const THEIRS = partsChange([LAMP, RING], [{ ...LAMP, coins: 9 }, RING, STAND]);

test('a person sees the lists that a press will save when somebody adds to them meanwhile', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor'] });
			yield* house.change({
				nearIds: { added: ['terrace'], removed: ['corridor'] },
				extras: partsChange(FIRST.extras, [LAMP, RING])
			});
			const session = yield* open(house);
			yield* session.goBack();
			const hall = { added: ['hall'], removed: [] };
			yield* house.change({ nearIds: hall, extras: THEIRS }, 'reception');
			yield* session.wait('1 second');
			yield* session.streamed;
			yield* session.expect(line('Nearby')).toHaveText(/Today: .*: Amber Corridor\s+Slate Hall$/s);
			yield* session
				.expect(line('Extras'))
				.toHaveText(/Coins 9.*Tripod.*: (?=.*Softbox lamp, Coins 9)(?=.*Tripod).*White backdrop/s);
			expect(session.says()).toBe('2 extras will differ from that day.');
			yield* session.submit();
			if (session.root.all(surface).length > 0) {
				yield* session.click(HtmlLocator.role('button', { name: 'Keep yours for nearby' }));
				yield* session.submit();
			}
			yield* session.expect(surface).toBeAbsent();
			const { nearIds, extras } = yield* valuesOf(house);
			expect(nearIds?.toSorted()).toEqual(['corridor', 'hall']);
			expect(Object.fromEntries((extras ?? []).map(({ name, coins }) => [name, coins]))).toEqual({
				'Softbox lamp': 9,
				'White backdrop': 3,
				Tripod: 5
			});
		})
	));

test('a part that a person leaves out stays out after a question', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, extras: partsChange(FIRST.extras, [LAMP, RING]) });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.press(button('Correct extras'));
			yield* session.click(box('Softbox lamp'));
			yield* session.expect(ticked('Softbox lamp')).toBeAbsent();
			const without = partsChange([LAMP, RING], [RING]);
			yield* house.change({ capacity: 7, extras: without }, 'reception');
			yield* session.submit();
			yield* session.click(HtmlLocator.role('button', { name: 'Use 7 for capacity' }));
			yield* session.expect(ticked('Softbox lamp')).toBeAbsent();
			yield* session.submit();
			expect((yield* valuesOf(house)).extras).toEqual([BACKDROP]);
		})
	));

test('a question about a record names both records', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ locationId: 'terrace' });
			const session = yield* open(house);
			yield* session.goBack();
			yield* house.change({ locationId: 'hall' }, 'reception');
			yield* session.submit();
			yield* session
				.expect(HtmlLocator.role('button', { name: 'Use Slate Hall for location' }))
				.toExist();
			yield* session.click(
				HtmlLocator.role('button', { name: 'Keep Amber Corridor for location' })
			);
			yield* session.submit();
			expect(yield* valuesOf(house)).toMatchObject({ locationId: 'corridor' });
		})
	));

test('an entry has no button when the update asks for more than the record holds', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			const { client } = house;
			yield* client.CreatePlate({ id: 'a', name: 'Door', text: 'First' });
			const { commits } = yield* client.WritePlate({ id: 'a', text: 'Second', because: 'New' });
			yield* client.PlateDetails({ id: 'a' }, { atLeast: commits });
			const session = yield* open(house, 'office', '/plates/a');
			yield* session.expect(Locator.text('History')).toExist();
			yield* session.expect(back).toBeAbsent();
		})
	));

test('a person who has lost the right reads so in the dialog', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* house.rank('office', 'caretaker');
			yield* session.click(backAt(1));
			yield* session.wait('2 seconds');
			yield* session.expect(surface).toHaveText(/You do not have the right to do this\./);
		})
	));

test('a value that a person may no longer see is not called empty', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4, coins: 99 });
			const session = yield* open(house);
			yield* session.goBack();
			yield* house.rank('office', 'reception');
			yield* session.submit();
			expect(session.says()).toBe('Nothing changed yet. Coins per hour will stay as it is today.');
		})
	));

test('a person reads that somebody else has brought the values back already', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4 });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.expect(ticked('Capacity')).toExist();
			yield* house.change({ capacity: 12 }, 'reception');
			yield* session.wait('1 second');
			yield* session.streamed;
			yield* session.expect(surface).toHaveText(/Amber Studio has these values already\./);
			yield* session.expect(ticked('Capacity')).toBeAbsent();
			yield* session.press(button('Correct capacity'));
			yield* session.type(field('Capacity'), '9');
			yield* session.expect(ticked('Capacity')).toExist();
			expect(session.label()).toBe('Bring back 1 value');
		})
	));

test('a list whose records went out and came back is no change', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add({ nearIds: ['corridor', 'terrace'] });
			yield* house.change({ capacity: 4, nearIds: { added: [], removed: ['corridor'] } });
			yield* house.change({ nearIds: { added: ['corridor'], removed: [] } });
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* session.expect(line('Capacity')).toExist();
			yield* session.expect(line('Nearby')).toBeAbsent();
			expect(session.label()).toBe('Bring back 1 value');
		})
	));

test('a value that both changed goes back once a person keeps it', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* house.change({ capacity: 7 }, 'reception');
			yield* session.submit();
			const theirs = yield* house.found();
			expect(theirs.history[0]).toMatchObject({
				person: PEOPLE.reception.name,
				at: theirs.record.changedAt
			});
			yield* session.click(HtmlLocator.role('button', { name: 'Keep 12 for capacity' }));
			yield* session.submit();
			const ours = yield* house.found();
			expect(ours.history[0]).toMatchObject({
				person: PEOPLE.office.name,
				at: ours.record.changedAt
			});
			expect(yield* valuesOf(house)).toMatchObject({ capacity: 12, priceFactor: 1.25 });
		})
	));

test('a record that somebody archives meanwhile tells the person that nothing was saved', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* session.goBack(1);
			yield* house.client.ArchiveStudio({ id: 's' });
			yield* session.submit();
			yield* session.expect(within(HtmlLocator.role('alert'))).toHaveText(/was not saved/);
			yield* session
				.expect(within(HtmlLocator.role('button', { name: /^Bring back/ })))
				.toBeAbsent();
		})
	));

test('a state that is gone by the time of the press says so', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* house.client.ArchiveStudio({ id: 's' });
			yield* session.goBack(1);
			yield* session
				.expect(surface)
				.toHaveText(/Amber Studio is archived\. No value can come back\./);
			yield* session.press(
				within(Locator.and(button('Close'), Locator.text('Close', { exact: true })))
			);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('the button waits for the values, and a second press opens no second dialog', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* Latch.close(house.line);
			yield* session.click(backAt(1));
			yield* session.expect(backAt(1)).toHaveAttribute('aria-busy', 'true');
			yield* session.click(backAt(0));
			yield* session.expect(surface).toBeAbsent();
			yield* Latch.open(house.line);
			yield* session.answered;
			yield* session.expect(surface).toHaveCount(1);
			yield* session.expect(line('Capacity')).toExist();
			yield* session.expect(backAt(1)).toHaveAttribute('aria-busy', false);
		})
	));

test('a person reads that the values take long, and then gets them', () =>
	run(
		Effect.gen(function* () {
			const house = yield* changed;
			const session = yield* open(house);
			yield* Latch.close(house.line);
			yield* session.click(backAt(1));
			yield* session.wait('2 seconds');
			yield* session.expect(surface).toHaveText(/The values of that day have not arrived yet\./);
			yield* session.expect(backAt(1)).toHaveAttribute('aria-busy', false);
			yield* Latch.open(house.line);
			yield* session.answered;
			expect(session.label()).toBe('Bring back 5 values');
		})
	));

test('an entry that a person opens again after a while has the values of now', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({ capacity: 4 });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.expect(line('Capacity')).toHaveText(/Today: 4/);
			yield* session.press(within(button('Cancel')));
			yield* session.follow('/studios');
			yield* session.answered;
			yield* house.change({ capacity: 7, notes: 'Mind the step.' }, 'reception');
			yield* session.follow('/studios/s');
			yield* session.answered;
			yield* session.goBack(1);
			yield* session.expect(line('Capacity')).toHaveText(/Today: 7/);
			yield* session.expect(line('Notes')).toHaveText(/Today: Mind the step\./);
			expect(session.label()).toBe('Bring back 2 values');
		})
	));

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

const openLocation = Effect.gen(function* () {
	const demo = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8), quotes: [] });
	const stored = Effect.map(demo.client.LocationDetails({ id: '2' }), (found) => found?.record);
	const before = yield* stored;
	const { commits } = yield* demo.client.UpdateLocation({
		id: '2',
		revision: before?.revision ?? 0,
		changes: { name: 'Harbor Depot', floor: 'Attic' }
	});
	yield* demo.client.LocationDetails({ id: '2' }, { atLeast: commits });
	const session = yield* visit(demo.url, { url: '/locations/2' });
	yield* session.answered;
	yield* session.click(backAt(0));
	yield* session.answered;
	yield* session.expect(line('Floor')).toHaveText(/Today: Attic/);
	return { ...demo, session, stored, before };
});

const DESK = { key: 'Desk', value: '12' };

const openDetails = Effect.gen(function* () {
	const { url, client } = yield* startDemo({
		...set,
		bookings: set.bookings.slice(0, 8),
		quotes: []
	});
	const stored = Effect.map(client.LocationDetails({ id: '1' }), (found) => found?.record);
	const old = (yield* stored)?.details ?? [];
	const change = Effect.fn(function* (after: typeof old) {
		const record = yield* stored;
		const { commits } = yield* client.UpdateLocation({
			id: '1',
			revision: record?.revision ?? 0,
			changes: { details: entriesChange(record?.details ?? [], after) }
		});
		yield* client.LocationDetails({ id: '1' }, { atLeast: commits });
	});
	yield* change(old.slice(1));
	const session = yield* visit(url, { url: '/locations/1' });
	yield* session.answered;
	yield* session.click(backAt(0));
	yield* session.answered;
	const addDesk = Effect.gen(function* () {
		yield* change([...old.slice(1), DESK]);
		yield* session.wait('1 second');
		yield* session.streamed;
	});
	const press = Effect.gen(function* () {
		yield* session.click(send);
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		return Object.fromEntries(
			((yield* stored)?.details ?? []).map(({ key, value }) => [key, value])
		);
	});
	const stands = Object.fromEntries([...old, DESK].map(({ key, value }) => [key, value]));
	return { session, old, addDesk, press, stands };
});

test('a person sees the lines that a press will save when somebody adds one meanwhile', () =>
	run(
		Effect.gen(function* () {
			const { session, old, addDesk, press, stands } = yield* openDetails;
			yield* addDesk;
			const named = new RegExp(`Today: .*Desk.*: (?=.*${old[0]?.key}).*Desk`, 's');
			yield* session.expect(line('Details')).toHaveText(named);
			expect(yield* press).toEqual(stands);
		})
	));

test('a line that somebody adds stays when a person corrects the list', () =>
	run(
		Effect.gen(function* () {
			const { session, old, addDesk, press, stands } = yield* openDetails;
			yield* session.click(button('Correct details'));
			yield* session.answered;
			const value = Locator.inside(
				HtmlLocator.role('group', { name: 'Line 1' }),
				HtmlLocator.label('Value')
			);
			yield* session.type(within(value), 'Quay');
			yield* addDesk;
			expect(yield* press).toEqual({ ...stands, [old[0]?.key ?? '']: 'Quay' });
		})
	));

const heading = HtmlLocator.role('heading', { level: 1 });

test('the page shows the values that came back before it is read again', () =>
	run(
		Effect.gen(function* () {
			const { session, before } = yield* openLocation;
			yield* session.expect(heading).toHaveText('Harbor Depot');
			yield* session.hold(['LocationDetails']);
			yield* session.click(send);
			yield* session.progressed;
			yield* session.expect(heading).toHaveText(before?.name ?? '');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
		})
	));

const saveWithoutAnswer = Effect.gen(function* () {
	const location = yield* openLocation;
	const { session, before, cut, restore, dropReplyTo } = location;
	yield* dropReplyTo('UpdateLocation');
	yield* session.click(send);
	yield* session.progressed;
	yield* cut;
	yield* Effect.andThen(session.progressed, session.wait('2 seconds')).pipe(
		Effect.repeat({ times: 4 })
	);
	yield* session.progressed;
	yield* session.expect(Locator.text('No answer from the server')).toExist();
	yield* restore;
	yield* session.wait('2 seconds');
	yield* session.streamed;
	yield* session.expect(heading).toHaveText(before?.name ?? '');
	return location;
});

test('a save without an answer goes out again as it was, once the page has the new values', () =>
	run(
		Effect.gen(function* () {
			const { session, stored, before } = yield* saveWithoutAnswer;
			yield* session.click(within(button('Send again')));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text(`${before?.name} saved`)).toExist();
			expect(new Set(session.commandIds('UpdateLocation')).size).toBe(1);
			expect(yield* stored).toMatchObject({ name: before?.name, floor: before?.floor });
		})
	));

test('a person who goes on after a save without an answer reads what was stored', () =>
	run(
		Effect.gen(function* () {
			const { session, before } = yield* saveWithoutAnswer;
			yield* session.click(box('Name'));
			yield* session.expect(line('Floor')).toHaveText(new RegExp(`Today: ${before?.floor}`));
			yield* session.expect(send).toHaveText('Bring back 0 values');
		})
	));

test('the newest entry and the page of an archived record have no button', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			const session = yield* open(house);
			yield* session.expect(back).toBeAbsent();
			yield* house.change({ capacity: 4 });
			yield* house.client.ArchiveStudio({ id: 's' });
			const later = yield* open(house);
			yield* later.expect(back).toBeAbsent();
		})
	));

test('a file that somebody took off comes back', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openHall;
			const about = { type: 'application/pdf', size: 100 };
			const { reply } = yield* client.RequestMachineFile({ id: 'm', field: 'manual', ...about });
			const manual = { key: reply.key, name: 'first.pdf', ...about };
			yield* client.CreateMachine({ id: 'm', name: 'Drill', manual, pictures: [] });
			const { commits } = yield* client.UpdateMachine({
				id: 'm',
				revision: 1,
				changes: { manual: null }
			});
			yield* client.MachineDetails({ id: 'm' }, { atLeast: commits });
			const session = yield* open('/machines/m');
			yield* session.click(back);
			yield* session.answered;
			yield* session.expect(line('Manual')).toHaveText(/first\.pdf$/);
			yield* session.expect(button('Correct manual')).toBeAbsent();
			yield* session.pressButton('Bring back 1 value');
			yield* session.expect(surface).toBeAbsent();
			expect((yield* client.MachineDetails({ id: 'm' }))?.record.manual).toEqual(manual);
		})
	));

test('each line of an address comes back by itself', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			const old = {
				street: 'Mill Lane 4',
				line2: '',
				postalCode: '52062',
				city: 'Aachen',
				country: 'DE'
			};
			yield* house.add({ address: old });
			yield* house.change({ address: { ...old, street: 'Oak Road', city: 'Bonn' } });
			const session = yield* open(house);
			yield* session.goBack();
			yield* session.expect(line('Address, city')).toHaveText(/Bonn.*Aachen$/);
			yield* session.click(box('Address, street and number'));
			yield* session.submit();
			expect((yield* valuesOf(house)).address).toEqual({ ...old, street: 'Oak Road' });
		})
	));

test('an address that came later goes again with one press', () =>
	run(
		Effect.gen(function* () {
			const house = yield* openHouse;
			yield* house.add();
			yield* house.change({
				address: {
					street: 'Mill Lane 4',
					line2: '',
					postalCode: '52062',
					city: 'Aachen',
					country: 'DE'
				}
			});
			const session = yield* open(house);
			yield* session.goBack();
			expect(session.label()).toBe('Bring back 4 values');
			yield* session.submit();
			yield* session.expect(surface).toBeAbsent();
			expect((yield* valuesOf(house)).address).toBeNull();
		})
	));
