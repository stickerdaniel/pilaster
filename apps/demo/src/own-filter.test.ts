import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { OFFICE, openLending, RECEPTION } from './testing/lending.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<Effect.Success<typeof openLending>['open']>>;
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const itemsIn = (session: Session) => session.rows().map((row) => /^[A-Z][a-z]{2}/.exec(row)?.[0]);
const option = (name: string) => HtmlLocator.role('option', { name });
const due = HtmlLocator.role('combobox', { name: 'Due' });
const addressOf = ({ history }: Session) => history.current().url;

test('a filter by a condition stands in the bar, in its words, in the address and in a view', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openLending;
			const session = yield* open('/loans?Late=overdue');
			expect(itemsIn(session)).toEqual(['Awl', 'Cap']);

			const both = yield* open('/loans?Keeper=mine&Keeper=dear');
			expect(itemsIn(both)).toEqual(['Awl', 'Cap']);
			yield* press(both, button('Kept by: You or Somebody who pays'));
			yield* both.expect(option('You')).toHaveAttribute('aria-selected', 'true');
			yield* press(both, option('You'));
			expect(addressOf(both)).toBe('/loans?Keeper=dear');
			expect(itemsIn(both)).toEqual(['Cap']);

			yield* press(session, button('Save view'));
			const dialog = HtmlLocator.role('dialog', { name: /view$/ });
			yield* session.type(Locator.inside(dialog, HtmlLocator.label('Name')), 'Late ones');
			yield* press(session, Locator.inside(dialog, button('Save view')));
			yield* session.follow('/loans');
			yield* session.answered;
			expect(itemsIn(session)).toEqual(['Awl', 'Bow', 'Cap', 'Dye']);
			const [saved] = session.root.all(HtmlLocator.role('link', { name: 'Late ones' }));
			const href = saved && 'attrs' in saved ? saved.attrs?.['href'] : undefined;
			expect(href).toContain('Late=overdue');
			yield* session.follow(String(href));
			yield* session.answered;
			expect(itemsIn(session)).toEqual(['Awl', 'Cap']);
		})
	));

test('an address keeps the name of the choice, and one that is gone opens the list without the filter', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openLending;
			const session = yield* open('/lent');
			yield* session.expect(due).toHaveText('Due: any');
			yield* press(session, due);
			yield* press(session, option('Overdue'));
			expect(addressOf(session)).toBe('/lent?Late=overdue');
			expect(itemsIn(session)).toEqual(['Awl', 'Cap']);
			for (const gone of ['?Late=gone', '?Late=overdue&Late=gone', '?Gone=overdue'])
				expect(itemsIn(yield* open(`/loans${gone}`))).toEqual(['Awl', 'Bow', 'Cap', 'Dye']);
		})
	));

test('a card counts by a filter with a condition, and is absent for a person without it', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openLending;
			const card = Locator.inside(
				Locator.tag('main'),
				HtmlLocator.role('link', { name: 'Overdue loans' })
			);
			const session = yield* open('/desk');
			const [link] = session.root.all(card);
			expect(link && 'attrs' in link && link.attrs?.['href']).toContain('/loans?Late=overdue');
			expect(session.root.all(Locator.tag('main')).map(Locator.textOf).join()).toMatch(
				/Overdue loans\s*2/
			);
			const reception = yield* open('/desk', { person: RECEPTION });
			yield* reception.expect(HtmlLocator.role('link', { name: 'All loans' })).toExist();
			yield* reception.expect(card).toBeAbsent();
		})
	));

const notices = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('main'), HtmlLocator.role('status')))
		.map(Locator.textOf)
		.join();

test('a view with a dropped choice keeps the other one and says so', () =>
	run(
		Effect.gen(function* () {
			const { open, keeps } = yield* openLending;
			yield* keeps(OFFICE, { Keeper: ['mine', 'gone'] });
			const session = yield* open('/loans?Keeper=mine&saved_view=kept');
			expect(itemsIn(session)).toEqual(['Awl']);
			expect(notices(session)).toContain('This view had a filter that the list no longer has.');
		})
	));

test('a view with a closed filter of its own opens and names it', () =>
	run(
		Effect.gen(function* () {
			const { open, keeps } = yield* openLending;
			yield* keeps(RECEPTION, { Late: ['overdue'], state: ['out'] });
			const session = yield* open('/loans', { person: RECEPTION });
			const [link] = session.root.all(HtmlLocator.role('link', { name: 'Kept' }));
			const href = link && 'attrs' in link ? String(link.attrs?.['href']) : '';
			expect(href).toContain('state=out');
			expect(href).not.toContain('Late');
			yield* session.follow(href);
			yield* session.answered;
			expect(itemsIn(session)).toEqual(['Awl', 'Cap', 'Dye']);
			expect(notices(session)).toContain('This view also filters by Due, which is closed to you.');
			yield* session.expect(HtmlLocator.role('combobox', { name: 'Kept by' })).toExist();
			yield* session.expect(due).toBeAbsent();
			yield* session.expect(Locator.text('Due', { exact: true })).toExist();
			const lens = yield* open('/lent', { person: RECEPTION });
			yield* lens.expect(due).toBeAbsent();
			expect(itemsIn(lens)).toEqual([]);
		})
	));

const sides = Locator.inside(
	HtmlLocator.role('navigation', { name: /loans/i }),
	HtmlLocator.role('link', { name: /^(Active|Archived)/ })
);
const offeredForAll = Effect.fn(function* (session: Session) {
	yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
	yield* press(session, HtmlLocator.role('button', { name: / selected loans?$/ }));
	return session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf);
});

test('a choice that names archived shows its records without "Active" and "Archived", and offers what fits them', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openLending;
			const { commits } = yield* client.ArchiveLoan({ id: 'awl' });
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast: commits });

			const list = yield* open('/loans');
			expect(list.root.all(sides).map(Locator.textOf)).toEqual(['Active 3', 'Archived 1']);
			expect(yield* offeredForAll(list)).toEqual(['Archive 3 loans']);

			const away = yield* open('/loans?archived=true&Place=away');
			expect(addressOf(away)).toBe('/loans?Place=away');
			expect(itemsIn(away)).toEqual(['Awl']);
			yield* away.expect(sides).toBeAbsent();
			expect(yield* offeredForAll(away)).toEqual(['Restore 1 loan']);

			const both = yield* open('/loans?Place=away&Place=out');
			expect(itemsIn(both)).toEqual(['Awl', 'Cap', 'Dye']);
			yield* both.expect(sides).toBeAbsent();
			expect(yield* offeredForAll(both)).toEqual(['Archive 3 loans', 'Restore 3 loans']);
		})
	));

test('an address loses a filter that is closed to the person', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openLending;
			const session = yield* open('/loans?Late=overdue&state=out', { person: RECEPTION });
			expect(addressOf(session)).toBe('/loans?state=out');
			expect(itemsIn(session)).toEqual(['Awl', 'Cap', 'Dye']);
		})
	));

test('an open list takes in a loan that falls due within a minute', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openLending;
			const session = yield* open('/loans?Late=overdue');
			const due = Date.now();
			const loan = { state: 'out', holder: 'Cleo Crane', fee: 0 } as const;
			const { commits } = yield* client.CreateLoan({ ...loan, id: 'eel', item: 'Eel', due });
			yield* client.LoanCount({ search: '', filters: {} }, { atLeast: commits });
			expect(itemsIn(session)).toEqual(['Awl', 'Cap']);
			yield* session.wait('1 minute');
			yield* session.wait('1 second');
			yield* session.answered;
			expect(itemsIn(session)).toEqual(['Awl', 'Cap', 'Eel']);
		})
	));
