import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { openLending } from './testing/lending.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<Effect.Success<typeof openLending>['open']>>;
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const itemsIn = (session: Session) => session.rows().map((row) => /^[A-Z][a-z]{2}/.exec(row)?.[0]);
const option = (name: string) => HtmlLocator.role('option', { name });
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
			yield* session.expect(HtmlLocator.role('combobox', { name: 'Due' })).toHaveText('Due: any');
			const [saved] = session.root.all(HtmlLocator.role('link', { name: 'Late ones' }));
			const href = saved && 'attrs' in saved ? saved.attrs?.['href'] : undefined;
			expect(href).toContain('Late=overdue');
			yield* session.follow(String(href));
			yield* session.answered;
			expect(itemsIn(session)).toEqual(['Awl', 'Cap']);
		})
	));
