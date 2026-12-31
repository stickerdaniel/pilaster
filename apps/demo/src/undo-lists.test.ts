import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { entriesChange, partsChange } from '#repo/core';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import { startDemo } from './testing/server.ts';
import { HINGE, openStall, PEOPLE } from './testing/stall.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);
const undo = Locator.inside(toast, HtmlLocator.role('button', { name: 'Undo' }));

const editing = Effect.gen(function* () {
	const stall = yield* openStall();
	const session = yield* visit('', {
		url: '/goods/hinge/edit',
		person: PEOPLE.office.id,
		views: stall.views,
		measured: true
	});
	yield* session.answered;
	const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	const save = Effect.gen(function* () {
		yield* press(within(button('Save')));
		yield* session.expect(surface).toBeAbsent();
	});
	const record = Effect.map(stall.found(), ({ record }) => record);
	const removePacket = (number: number) =>
		Effect.andThen(
			session.click(within(button(`Actions for packet ${number}`))),
			session.click(HtmlLocator.role('menuitem', { name: 'Remove' }))
		);
	return { ...stall, session, press, save, record, removePacket };
});

const { packets, facts } = HINGE;
const [box, bag, tin] = packets;

describe('a list of parts', () => {
	test('a removed part comes back at its place, and a change of another part stays', () =>
		run(
			Effect.gen(function* () {
				const { session, press, save, record, change, removePacket } = yield* editing;
				yield* removePacket(2);
				yield* save;
				expect((yield* record).packets).toEqual([box, tin]);
				yield* change({ packets: partsChange([box, tin], [box, { ...tin, price: 5 }]) });
				yield* press(undo);
				yield* session.expect(toast).toHaveText('Bag is back');
				expect((yield* record).packets).toEqual([box, bag, { ...tin, price: 5 }]);
			})
		));

	test('a part that somebody brought back with another price keeps that price', () =>
		run(
			Effect.gen(function* () {
				const { session, press, save, record, change, removePacket } = yield* editing;
				yield* removePacket(2);
				yield* save;
				const after = [box, { ...bag, price: 9 }, tin];
				yield* change({ packets: partsChange([box, tin], after) });
				yield* press(undo);
				yield* session
					.expect(toast)
					.toHaveText(/^The change staysBea Birch changed it meanwhile\./);
				expect((yield* record).packets).toEqual(after);
			})
		));

	test('a save has no button when somebody else had removed one of its parts before', () =>
		run(
			Effect.gen(function* () {
				const { session, save, record, change, removePacket } = yield* editing;
				yield* removePacket(2);
				yield* removePacket(1);
				yield* change({ packets: partsChange(packets, [box, tin]) });
				yield* save;
				expect((yield* record).packets).toEqual([tin]);
				yield* session.expect(toast).toHaveText('Hinge saved');
				yield* session.expect(undo).toBeAbsent();
			})
		));
});

describe('a list of keys and values', () => {
	test('a removed key comes back, and a key that somebody added stays', () =>
		run(
			Effect.gen(function* () {
				const { session, press, save, record, change } = yield* editing;
				yield* session.click(within(button('Remove Colour')));
				yield* save;
				const [, weight] = facts;
				const size = { key: 'Size', value: '4 cm' };
				const { changed } = yield* change({ facts: entriesChange([weight], [weight, size]) });
				expect(changed).toEqual(['facts']);
				yield* press(undo);
				yield* session.expect(toast).toHaveText('Facts: the former values are back');
				expect(new Set((yield* record).facts)).toEqual(new Set([...facts, size]));
			})
		));

	test('a save has no button when somebody else had removed one of its keys before', () =>
		run(
			Effect.gen(function* () {
				const { session, save, record, change } = yield* editing;
				yield* session.click(within(button('Remove Colour')));
				yield* session.click(within(button('Remove Weight')));
				yield* change({ facts: entriesChange(facts, [facts[1]]) });
				yield* save;
				expect((yield* record).facts).toEqual([]);
				yield* session.expect(toast).toHaveText('Hinge saved');
				yield* session.expect(undo).toBeAbsent();
			})
		));
});

describe('a file', () => {
	const about = { type: 'application/pdf', size: 100 };
	const photo = { type: 'image/png', size: 100 };

	const openMachine = Effect.gen(function* () {
		const { client, open } = yield* openHall;
		const askFor = (field: 'manual' | 'pictures.file', file: typeof about) =>
			Effect.map(client.RequestMachineFile({ id: 'm', field, ...file }), ({ reply }) => reply.key);
		const manual = { key: yield* askFor('manual', about), name: 'first.pdf', ...about };
		const file = { key: yield* askFor('pictures.file', photo), name: 'front.png', ...photo };
		const pictures = [{ id: 'front', about: 'The front', year: 2026, file }];
		const { commits } = yield* client.CreateMachine({ id: 'm', name: 'Drill', manual, pictures });
		yield* client.MachineDetails({ id: 'm' }, { atLeast: commits });
		const session = yield* open('/machines/m/edit');
		const record = Effect.map(client.MachineDetails({ id: 'm' }), (found) => found?.record);
		const undone = Effect.andThen(session.click(undo), session.answered);
		return { session, record, undone, manual, pictures };
	});

	test('a file that a save took out is there again', () =>
		run(
			Effect.gen(function* () {
				const { session, record, undone, manual } = yield* openMachine;
				yield* session.pressButton('Remove first.pdf');
				yield* session.pressButton('Save');
				expect((yield* record)?.manual).toBeNull();
				yield* undone;
				expect((yield* record)?.manual).toEqual(manual);
			})
		));

	test('a picture that a save took out is there again', () =>
		run(
			Effect.gen(function* () {
				const { session, record, undone, pictures } = yield* openMachine;
				yield* session.pressButton('Actions for picture 1');
				yield* session.click(HtmlLocator.role('menuitem', { name: 'Remove' }));
				yield* session.pressButton('Save');
				expect((yield* record)?.pictures).toEqual([]);
				yield* undone;
				expect((yield* record)?.pictures).toEqual(pictures);
			})
		));
});

describe('a link', () => {
	const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
	const [repair] = set.repairs.filter(({ archived, internal }) => !archived && !internal);
	const firm = set.firms.find(({ name }) => name === 'Halden Heating');
	const quote = { repair: repair?.id ?? '', firm: firm?.id ?? '', price: 120, day: '2027-01-04' };
	const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [quote] };

	const openRepair = Effect.gen(function* () {
		const { url, client } = yield* startDemo(few);
		const session = yield* visit(url, { url: `/repairs/${quote.repair}` });
		yield* session.answered;
		const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
		yield* session.click(button(`Actions for Halden Heating, ${repair?.title}`));
		yield* press(HtmlLocator.role('menuitem', { name: 'Remove quote' }));
		yield* press(within(button('Remove quote')));
		const quotes = Effect.map(
			client.QuotePage({
				search: '',
				filters: {},
				sort: { by: 'price', descending: false },
				take: 25,
				after: null
			}),
			({ entries }) => entries.map(({ record }) => record)
		);
		return { client, session, press, quotes };
	});

	test('a removed link is there again with its price', () =>
		run(
			Effect.gen(function* () {
				const { client, session, press, quotes } = yield* openRepair;
				expect(yield* quotes).toEqual([]);
				yield* press(undo);
				yield* session.expect(toast).toHaveText(/is back$/);
				expect(yield* quotes).toMatchObject([quote]);
				const found = yield* client.QuoteDetails({ id: `${quote.repair}:${quote.firm}` });
				expect(found?.history.map(({ title }) => title)).toEqual(['Added', 'Removed', 'Added']);
			})
		));

	test('a link that somebody made again keeps their price', () =>
		run(
			Effect.gen(function* () {
				const { client, session, press, quotes } = yield* openRepair;
				yield* client.AddQuote({ ...quote, repair: [quote.repair], firm: [quote.firm], price: 99 });
				yield* press(undo);
				yield* session.expect(toast).toHaveText(/^Somebody linked them again/);
				expect(yield* quotes).toMatchObject([{ ...quote, price: 99 }]);
			})
		));
});
