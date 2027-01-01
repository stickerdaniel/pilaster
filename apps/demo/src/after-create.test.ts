import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { heading, toast } from './testing/orders.ts';
import { startDemo } from './testing/server.ts';
import { openTickets } from './testing/tickets.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const input = HtmlLocator.label;
const LIST = '/tickets';
const ELM = '/tickets/elm';
const NEW = '/tickets/new';
const opens = Locator.inside(toast, button('Open'));
const create = button('Create ticket');

interface Asked {
	readonly tag: string;
	readonly payload: { readonly atLeast?: ReadonlyArray<{ readonly stream: string }> };
}

test('after the form of a page, a person stands on the new record, and "Back" leads to the list', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address, visits, back } = yield* openTickets(LIST, {
				shape: 'page'
			});
			yield* press(button('New ticket'));
			yield* session.type(input('Name'), 'Elm');
			yield* press(create);
			yield* session.expect(heading).toHaveText('Elm');
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText('Elm created');
			expect(visits()).toEqual([LIST, ELM]);
			yield* back;
			expect(address()).toBe(LIST);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('the address of a form alone leads to the new record too', () =>
	run(
		Effect.gen(function* () {
			const { session, press, visits } = yield* openTickets(NEW, { shape: 'page' });
			yield* session.type(input('Name'), 'Elm');
			yield* press(create);
			yield* session.expect(heading).toHaveText('Elm');
			expect(visits()).toEqual([ELM]);
		})
	));

test('the page of a new record waits until the record can be read', () =>
	run(
		Effect.gen(function* () {
			const { set } = yield* generateFixtures(Date.UTC(2027, 0, 4, 12), 1000);
			const demo = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
			const session = yield* visit(demo.url, { url: '/rooms/new' });
			yield* session.answered;
			yield* session.type(input('Name'), 'Attic');
			yield* session.type(input('Capacity'), '4');
			yield* session.click(button('Create room'));
			yield* session.answered;
			yield* session.expect(heading).toHaveText('Attic');
			const id = session.history.current().url.replace('/rooms/', '');
			const reads = demo.traffic
				.filter(({ asked }) => asked.includes(`"${id}"`))
				.map(({ asked }) => JSON.parse(asked) as Asked)
				.filter(({ tag }) => tag === 'RoomDetails');
			expect(reads.length).toBeGreaterThan(0);
			for (const { payload } of reads)
				expect(payload.atLeast?.map(({ stream }) => stream)).toContain(`Room/${id}`);
		})
	));

test.each(['dialog', 'panel'] as const)(
	'after a %s, a person stays in the list, and "Open" leads to the new record',
	(shape) =>
		run(
			Effect.gen(function* () {
				const { session, press, address, back } = yield* openTickets(LIST, { shape });
				yield* press(button('New ticket'));
				yield* session.type(input('Name'), 'Elm');
				yield* press(create);
				expect(address()).toBe(LIST);
				yield* session.expect(surface).toBeAbsent();
				yield* session.expect(toast).toHaveText(/^Elm created/);
				yield* press(opens);
				expect(address()).toBe(ELM);
				yield* session.expect(heading).toHaveText('Elm');
				yield* session.expect(toast).toBeAbsent();
				yield* back;
				expect(address()).toBe(LIST);
			})
		)
);

test('a new record that takes 7 seconds to read still gets "Open"', () =>
	run(
		Effect.gen(function* () {
			const { session, press, reads, address } = yield* openTickets(LIST, { shape: 'dialog' });
			yield* press(button('New ticket'));
			yield* session.type(input('Name'), 'Elm');
			yield* Latch.close(reads);
			yield* session.click(create);
			yield* session.wait('5 seconds');
			yield* session.wait('2 seconds');
			yield* session.expect(toast).toHaveText('Elm created');
			yield* Latch.open(reads);
			yield* session.answered;
			yield* press(opens);
			expect(address()).toBe(ELM);
		})
	));

const waiting = Effect.fn(function* () {
	const opened = yield* openTickets(LIST, { shape: 'page' });
	const { session, press, reads } = opened;
	yield* press(button('New ticket'));
	yield* session.type(input('Name'), 'Elm');
	yield* Latch.close(reads);
	yield* session.click(create);
	yield* session.wait('20 seconds');
	yield* session.expect(surface).toExist();
	yield* session.expect(toast).toHaveText('Elm created');
	return opened;
});

test('a form waits for its new record with the message, and creates it once', () =>
	run(
		Effect.gen(function* () {
			const { session, reads, names, address } = yield* waiting();
			yield* session.expect(Locator.and(create, Locator.attr('aria-disabled', 'true'))).toExist();
			yield* session.press('s', { code: 'KeyS', ctrl: true });
			yield* session.wait('1 second');
			expect(names()).toEqual(['Oak', 'Elm']);
			yield* Latch.open(reads);
			yield* session.answered;
			expect(address()).toBe(ELM);
			yield* session.expect(toast).toHaveText('Elm created');
			yield* session.wait('10 seconds');
			yield* session.expect(toast).toBeAbsent();
		})
	));

test('a person stands in the list with the message when the new record never comes', () =>
	run(
		Effect.gen(function* () {
			const { session, address } = yield* waiting();
			yield* session.wait('10 seconds');
			yield* session.wait('1 second');
			expect(address()).toBe(LIST);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText('Elm created');
			yield* session.wait('10 seconds');
			yield* session.expect(toast).toBeAbsent();
		})
	));

test('a person stands in the list with the message when the new record cannot be read', () =>
	run(
		Effect.gen(function* () {
			const { session, reads, failing, address } = yield* waiting();
			failing.add('elm');
			yield* Latch.open(reads);
			yield* session.answered;
			expect(address()).toBe(LIST);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText('Elm created');
		})
	));

test('a person who goes back before the new record is there stays in the list', () =>
	run(
		Effect.gen(function* () {
			const { session, reads, address } = yield* waiting();
			session.history.go(-1);
			yield* session.wait('1 second');
			expect(address()).toBe(LIST);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText('Elm created');
			yield* session.wait('5 seconds');
			yield* session.expect(toast).toBeAbsent();
			yield* Latch.open(reads);
			yield* session.answered;
			expect(address()).toBe(LIST);
		})
	));

test('"Create another" keeps the form open, and "Open" leads to the last record', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address } = yield* openTickets(LIST, { shape: 'page' });
			yield* press(button('New ticket'));
			yield* press(input('Create another'));
			yield* session.type(input('Name'), 'Elm');
			yield* press(create);
			expect(address()).toBe(NEW);
			yield* session.expect(input('Name')).toHaveValue('');
			yield* press(opens);
			expect(address()).toBe(ELM);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('"Open" asks a person first who has begun the next record', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address } = yield* openTickets(LIST, { shape: 'page' });
			yield* press(button('New ticket'));
			yield* press(input('Create another'));
			yield* session.type(input('Name'), 'Elm');
			yield* press(create);
			yield* session.type(input('Name'), 'Ash');
			yield* press(opens);
			expect(address()).toBe(NEW);
			yield* session.expect(HtmlLocator.role('alertdialog')).toExist();
			yield* session.expect(input('Name')).toHaveValue('Ash');
		})
	));

test.each(['dialog', 'page'] as const)(
	'a person who may not see the record that they created gets no "Open" after a %s',
	(shape) =>
		run(
			Effect.gen(function* () {
				const { session, press, address, names } = yield* openTickets(LIST, {
					shape,
					isHidden: true
				});
				yield* press(button('New ticket'));
				yield* session.type(input('Name'), 'Elm');
				yield* press(create);
				expect(names()).toEqual(['Oak', 'Elm']);
				expect(address()).toBe(LIST);
				yield* session.expect(surface).toBeAbsent();
				yield* session.expect(toast).toHaveText('Elm created');
			})
		)
);

test.each([
	['Ctrl S', 'dialog', { code: 'KeyS', ctrl: true }],
	['Ctrl S', 'panel', { code: 'KeyS', ctrl: true }],
	['Ctrl S', 'page', { code: 'KeyS', ctrl: true }]
] as const)('%s creates the record in a %s', (_, shape, held) =>
	run(
		Effect.gen(function* () {
			const { session, names } = yield* openTickets(NEW, { shape });
			yield* session.type(input('Name'), 'Elm');
			yield* session.press('s', held);
			yield* session.answered;
			expect(names()).toEqual(['Oak', 'Elm']);
			yield* session.expect(surface).toBeAbsent();
		})
	)
);

test.each(['dialog', 'page'] as const)(
	'Ctrl S creates nothing in a %s while it asks whether to discard',
	(shape) =>
		run(
			Effect.gen(function* () {
				const { session, press, names } = yield* openTickets(NEW, { shape });
				yield* session.type(input('Name'), 'Elm');
				yield* press(button('Cancel'));
				yield* session.expect(HtmlLocator.role('alertdialog')).toExist();
				yield* session.press('s', { code: 'KeyS', ctrl: true });
				yield* session.play.expectIgnored();
				expect(names()).toEqual(['Oak']);
				yield* session.expect(HtmlLocator.role('alertdialog')).toExist();
				yield* session.expect(input('Name')).toHaveValue('Elm');
			})
		)
);
