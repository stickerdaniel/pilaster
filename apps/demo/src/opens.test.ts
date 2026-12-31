import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { button, surface } from './testing/app.ts';
import { heading, openOrders, RECEPTION, toast } from './testing/orders.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const watchLog = Effect.map(
	Effect.acquireRelease(
		Effect.sync(() => vi.spyOn(console, 'log').mockImplementation(() => undefined)),
		(log) => Effect.sync(() => log.mockRestore())
	),
	(log) => () => log.mock.calls.flat().join('\n')
);
const input = HtmlLocator.label;
const ELM = { resourceName: 'Orders', id: 'elm' };
const LIST = '/orders?search=o&state=open';

test.each([
	['a record', ELM, '/orders/elm', 'Elm'],
	['a lens', { resourceName: 'Orders', lens: 'Late' }, '/late', 'Late'],
	['a page', { page: 'Rules' }, '/rules', 'Rules'],
	[
		'an address of the panel',
		{ title: 'Closed', href: '/orders?state=closed' },
		'/orders?state=closed',
		'Orders'
	]
])(
	'a person stands on %s that the action made, reads the message and goes back',
	(_, to, url, title) =>
		run(
			Effect.gen(function* () {
				const { session, pressInMenu, submit, address, back } = yield* openOrders(LIST, { to });
				yield* pressInMenu('Repeat');
				yield* submit('Repeat order');
				expect(address()).toBe(url);
				yield* session.expect(heading).toHaveText(title);
				yield* session.expect(toast).toHaveText(/^Oak repeated/);
				yield* session.expect(surface).toBeAbsent();
				yield* back;
				expect(address()).toBe(LIST);
				yield* session.expect(surface).toBeAbsent();
			})
		)
);

test.each([
	['a record that they may not see', { ...ELM, id: 'hidden' }],
	['a resource without the right to it', { resourceName: 'Vaults', id: 'gold' }],
	['a page without the right to it', { page: 'Safety' }],
	['an address without the right to it', { title: 'Vault', href: '/vaults/gold' }],
	['a resource that the panel lacks', { resourceName: 'Nothing', id: 'elm' }],
	['a lens that the panel lacks', { resourceName: 'Orders', lens: 'Nothing' }],
	['an address that the panel lacks', { title: 'Nothing', href: '/nothing/here' }],
	['an address that a browser would run', { title: 'Nothing', href: 'javascript:alert(1)' }],
	['nothing', undefined]
])('the message stands and the page stays for %s', (_, to) =>
	run(
		Effect.gen(function* () {
			const { session, press, submit, address } = yield* openOrders('/orders/oak', {
				to,
				person: RECEPTION
			});
			yield* press(button('Repeat'));
			yield* submit('Repeat order');
			expect(address()).toBe('/orders/oak');
			expect(session.history.entries()).toHaveLength(1);
			yield* session.expect(heading).toHaveText('Oak');
			yield* session.expect(toast).toHaveText(/^Oak repeated/);
			yield* session.expect(surface).toBeAbsent();
		})
	)
);

test('the log names a place that the panel lacks', () =>
	run(
		Effect.gen(function* () {
			const to = { resourceName: 'Orders', lens: 'Nothing' };
			const { press, submit } = yield* openOrders('/orders/oak', { to });
			const logged = yield* watchLog;
			yield* press(button('Repeat'));
			yield* submit('Repeat order');
			expect(logged()).toContain(JSON.stringify(to));
		})
	));

test.each([
	['Denied', '/orders/oak'],
	['Unknown', '/orders/elm']
] as const)('a read that ends with %s leaves the person at %s', (failure, url) =>
	run(
		Effect.gen(function* () {
			const { failing, press, submit, address } = yield* openOrders('/orders/oak', { to: ELM });
			failing.set('elm', failure);
			yield* press(button('Repeat'));
			yield* submit('Repeat order');
			expect(address()).toBe(url);
		})
	)
);

test('a person who went elsewhere meanwhile stays there', () =>
	run(
		Effect.gen(function* () {
			const { session, press, holdElm, address } = yield* openOrders('/orders/oak', {
				to: ELM
			});
			yield* press(button('Repeat'));
			const read = holdElm();
			yield* session.click(Locator.inside(surface, button('Repeat order')));
			yield* session.until(read.caught);
			yield* session.follow('/rules');
			yield* read.release;
			yield* session.answered;
			expect(address()).toBe('/rules');
			expect(session.history.entries()).toHaveLength(2);
		})
	));

test('an action without a question opens its place too', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address } = yield* openOrders('/orders/oak', { to: ELM });
			yield* press(button('Print'));
			expect(address()).toBe('/orders/elm');
			yield* session.expect(toast).toHaveText(/^Oak is printed/);
		})
	));

test('a text that nobody has saved is asked about before the page changes', () =>
	run(
		Effect.gen(function* () {
			const { session, press, holdRuns, address } = yield* openOrders('/orders/oak', { to: ELM });
			const run = holdRuns();
			yield* session.click(button('Print'));
			yield* session.until(run.caught);
			yield* session.click(button('Edit'));
			yield* session.until(
				Effect.promise(() => vi.waitUntil(() => session.play.root.all(input('Name')).length > 0))
			);
			yield* session.type(input('Name'), 'Old oak');
			yield* run.release;
			yield* session.answered;
			const question = HtmlLocator.role('alertdialog');
			yield* session.expect(question).toExist();
			expect(address()).toBe('/orders/oak/edit');
			yield* press(Locator.inside(question, button('Keep editing')));
			yield* session.expect(input('Name')).toHaveValue('Old oak');
			expect(address()).toBe('/orders/oak/edit');
		})
	));

for (const [action, submits] of [
	['Repeat', 'Repeat order'],
	['Print', undefined]
] as const)
	test(`an address outside is a link after "${action}", and nothing opens by itself`, () =>
		run(
			Effect.gen(function* () {
				const to = { title: 'Pay the order', href: 'https://pay.example.com/orders/elm' };
				const { session, press, submit, address } = yield* openOrders('/orders/oak', { to });
				yield* press(button(action));
				if (submits) yield* submit(submits);
				const link = Locator.inside(surface, HtmlLocator.role('link', { name: /^Pay the order/ }));
				yield* session.expect(link).toHaveAttribute('href', to.href);
				yield* session.expect(link).toHaveAttribute('target', '_blank');
				yield* session
					.expect(Locator.inside(surface, HtmlLocator.role('heading', { level: 2 })))
					.toHaveText(submits ? 'Oak repeated' : 'Oak is printed');
				expect(address()).toBe('/orders/oak');
				yield* press(Locator.inside(surface, Locator.text('Close')));
				yield* session.expect(surface).toBeAbsent();
			})
		));

test('a person who creates a record stands on it, and "Back" leads to the list', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address, back } = yield* openOrders(LIST, { to: ELM });
			yield* press(button('New order'));
			yield* session.type(input('Name'), 'Ash');
			yield* session.type(input('Start'), '2027-01-06T09:00');
			yield* session.type(input('End'), '2027-01-06T10:00');
			yield* press(button('Create order'));
			expect(address()).toBe('/orders/elm');
			yield* back;
			expect(address()).toBe(LIST);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('a person who creates another record stays in the form', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address } = yield* openOrders('/orders/new', { to: ELM });
			yield* press(HtmlLocator.label('Create another'));
			yield* session.type(input('Name'), 'Ash');
			yield* session.type(input('Start'), '2027-01-06T09:00');
			yield* session.type(input('End'), '2027-01-06T10:00');
			yield* press(button('Create order'));
			expect(address()).toBe('/orders/new');
			yield* session.expect(button('Create order')).toExist();
		})
	));

test('a removed record leads to the place, and "Back" to the list', () =>
	run(
		Effect.gen(function* () {
			const { session, press, submit, address, back } = yield* openOrders(LIST, { to: ELM });
			yield* session.follow('/orders/oak');
			yield* session.answered;
			yield* press(button('Merge'));
			yield* submit('Merge order');
			expect(address()).toBe('/orders/elm');
			yield* session.expect(heading).toHaveText('Elm');
			yield* back;
			expect(address()).toBe(LIST);
		})
	));

test('the list that follows a removed record leads to the place too', () =>
	run(
		Effect.gen(function* () {
			const { session, press, holdElm, address, back } = yield* openOrders(LIST, { to: ELM });
			yield* session.follow('/orders/oak');
			yield* session.answered;
			yield* press(button('Merge'));
			const read = holdElm();
			yield* session.click(Locator.inside(surface, button('Merge order')));
			yield* session.until(read.caught);
			session.history.go(-1);
			yield* session.settled;
			expect(address()).toBe(LIST);
			yield* read.release;
			yield* session.answered;
			expect(address()).toBe('/orders/elm');
			yield* back;
			expect(address()).toBe(LIST);
		})
	));

test('an undo changes the old record, and the person stays where they are', () =>
	run(
		Effect.gen(function* () {
			const { session, ran, press, address } = yield* openOrders('/orders/oak', { to: ELM });
			yield* press(button('Close it'));
			expect(address()).toBe('/orders/elm');
			yield* session.follow('/rules');
			yield* session.answered;
			yield* press(Locator.inside(toast, button('Undo')));
			expect(ran).toEqual(['Close', 'Reopen']);
			expect(address()).toBe('/rules');
		})
	));

test('an undo on the page that opened shows what became of its record', () =>
	run(
		Effect.gen(function* () {
			const { session, press, address } = yield* openOrders('/orders/oak', { to: ELM });
			yield* press(button('Close it'));
			yield* session.expect(heading).toHaveText('Elm');
			yield* press(Locator.inside(toast, button('Undo')));
			expect(address()).toBe('/orders/elm');
			yield* session.expect(heading).toHaveText('Elm, withdrawn');
		})
	));

test('a press on the calendar leads back to its days', () =>
	run(
		Effect.gen(function* () {
			const days = '/orders/calendar?view=week&day=2027-01-06';
			const { session, press, submit, address, back } = yield* openOrders(days, { to: ELM });
			yield* press(HtmlLocator.role('button', { name: /Oak/ }));
			yield* press(button('Repeat'));
			yield* submit('Repeat order');
			expect(address()).toBe('/orders/elm');
			yield* back;
			expect(address()).toBe(days);
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('a new order in the small form of the calendar leads to the place and back to the days', () =>
	run(
		Effect.gen(function* () {
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null });
					vi.stubGlobal('requestAnimationFrame', (draw: () => void) => setTimeout(draw));
				}),
				() => Effect.sync(() => vi.unstubAllGlobals())
			);
			const days = '/orders/calendar?view=week&day=2027-01-06';
			const { session, ran, press, address, back } = yield* openOrders(days, { to: ELM });
			yield* press(button('New order'));
			yield* session.expect(HtmlLocator.role('button', { name: 'More options' })).toExist();
			yield* session.type(input('Name'), 'Ash');
			yield* press(button('Create order'));
			expect(ran).toEqual(['Create']);
			expect(address()).toBe('/orders/elm');
			yield* back;
			expect(address()).toBe(days);
			yield* session.expect(surface).toBeAbsent();
		})
	));
