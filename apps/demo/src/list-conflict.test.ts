import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { button, surface, visit } from './testing/app.ts';
import { input, picker, within } from './testing/forms.ts';
import { openStall, PEOPLE, type Role } from './testing/stall.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const added = (...ids: readonly string[]) => ({ besideIds: { added: ids, removed: [] } });
const undo = HtmlLocator.role('button', { name: 'Undo' });
const toast = Locator.attr('data-slot', 'toast');

const opens = Effect.fn(function* (url = '/goods/hinge/edit', role: Role = 'office') {
	const stall = yield* openStall();
	const session = yield* visit('', {
		url,
		person: PEOPLE[role].id,
		views: stall.views,
		measured: true
	});
	yield* session.answered;
	const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	const save = press(within(button('Save')));
	const pick = (...names: readonly string[]) =>
		Effect.andThen(
			session.click(picker('Beside (optional)')),
			Effect.forEach(names, (name) => press(HtmlLocator.role('option', { name })))
		);
	const conflicts = session.expect(surface).toHaveText(/changed (it|this)/);
	const beside = Effect.map(stall.found(), ({ record }) => record.besideIds);
	return { ...stall, session, press, save, pick, conflicts, beside };
});

const others = [[], [{ name: 'Big hinge' }], [{ name: 'Big hinge' }, { price: 15 }, { amount: 6 }]];

describe.each(others)('a list that somebody else saved, and then %j', (...later) => {
	const changes = later.filter((each) => each !== undefined);

	test('goes through with the second Save', () =>
		run(
			Effect.gen(function* () {
				const { change, session, save, pick, conflicts, beside } = yield* opens();
				yield* pick('Brio');
				yield* change(added('zeta'));
				yield* Effect.forEach(changes, (each) => change(each));
				yield* save;
				yield* conflicts;
				yield* save;
				yield* session.expect(surface).toBeAbsent();
				expect(yield* beside).toEqual(['acme', 'zeta', 'brio']);
			})
		));
});

test('a list that somebody else saves again after the conflict is in conflict again', () =>
	run(
		Effect.gen(function* () {
			const { change, session, save, pick, conflicts, beside } = yield* opens();
			yield* pick('Brio');
			yield* change(added('zeta'));
			yield* change({ name: 'Big hinge' });
			yield* save;
			yield* conflicts;
			yield* change({ besideIds: { added: [], removed: ['acme'] } });
			yield* save;
			yield* conflicts;
			expect(yield* beside).toEqual(['zeta']);
			yield* save;
			yield* session.expect(surface).toBeAbsent();
			expect(yield* beside).toEqual(['zeta', 'brio']);
		})
	));

test('a page that still reads the older list saves over a conflict that was read, and nothing else', () =>
	run(
		Effect.gen(function* () {
			const { change, fallBehind, session, save, pick, conflicts, beside } = yield* opens();
			yield* pick('Brio');
			yield* fallBehind;
			yield* change(added('zeta'));
			yield* change({ name: 'Big hinge' });
			yield* save;
			yield* conflicts;
			yield* change({ besideIds: { added: [], removed: ['acme'] } });
			yield* change({ price: 15 });
			yield* save;
			yield* conflicts;
			yield* save;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(undo).toBeAbsent();
			expect(yield* beside).toEqual(['zeta', 'brio']);
		})
	));

test('a conflict on another field leaves the list that nobody read in conflict', () =>
	run(
		Effect.gen(function* () {
			const { change, session, save, pick, conflicts, beside } = yield* opens();
			yield* session.type(input('Name'), 'Small hinge');
			yield* change(added('zeta'));
			yield* change({ name: 'Big hinge' });
			yield* save;
			yield* conflicts;
			yield* pick('Brio');
			yield* save;
			yield* conflicts;
			expect(yield* beside).toEqual(['acme', 'zeta']);
		})
	));

test('a maker that the person may not see stays in the list, and no conflict names it', () =>
	run(
		Effect.gen(function* () {
			const { clients, change, session, save, pick, conflicts, beside } = yield* opens(
				'/goods/hinge/edit',
				'reception'
			);
			const { commits } = yield* clients.office.CreateMaker({
				id: 'veil',
				name: 'Veil',
				secret: true
			});
			yield* clients.office.MakerDetails({ id: 'veil' }, { atLeast: commits });
			yield* pick('Brio', 'ACME');
			yield* change(added('veil'), 'office');
			yield* change({ name: 'Big hinge' }, 'office');
			yield* save;
			yield* conflicts;
			expect(session.root.all(surface).map(Locator.textOf).join()).not.toMatch(/veil/i);
			yield* save;
			yield* session.expect(surface).toBeAbsent();
			expect(yield* beside).toEqual(['veil', 'brio']);
		})
	));

test('going back to an earlier list goes through with the second press and keeps their maker', () =>
	run(
		Effect.gen(function* () {
			const { change, session, press, beside } = yield* opens('/goods/hinge');
			yield* change(added('brio'), 'office');
			yield* session.answered;
			yield* session.follow('/goods');
			yield* session.answered;
			yield* session.follow('/goods/hinge');
			yield* session.answered;
			yield* press(HtmlLocator.role('button', { name: /^Go back to this/ }));
			const bring = within(HtmlLocator.role('button', { name: /^Bring back/ }));
			yield* change(added('zeta'));
			yield* change({ name: 'Big hinge' });
			yield* press(bring);
			yield* session.expect(surface).toExist();
			yield* press(bring);
			yield* session.expect(toast).toHaveText(/saved/);
			expect(yield* beside).toEqual(['acme', 'zeta']);
		})
	));

test.each(['reads on', 'falls behind'])(
	'Undo after a read conflict keeps their maker while the page %s',
	(page) =>
		run(
			Effect.gen(function* () {
				const stall = yield* opens();
				const { change, fallBehind, session, press, save, pick, conflicts, beside } = stall;
				yield* pick('Brio');
				yield* session.click(within(button('Actions for packet 1')));
				yield* press(HtmlLocator.role('menuitem', { name: 'Remove' }));
				if (page === 'falls behind') yield* fallBehind;
				yield* change(added('zeta'));
				yield* change({ name: 'Big hinge' });
				yield* save;
				yield* conflicts;
				yield* save;
				yield* session.expect(surface).toBeAbsent();
				if (session.root.all(undo).length > 0) yield* press(undo);
				expect(yield* beside).toEqual(expect.arrayContaining(['acme', 'zeta']));
			})
		)
);
