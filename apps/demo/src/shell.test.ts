import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { openStreet } from './testing/street.ts';

const OFFICE = '1';
const RECEPTION = '10';
const GROUP = 'Along the road';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof openStreet>>['session'];
type Target = Parameters<typeof Locator.inside>[1];

const area = (name: string) => HtmlLocator.role('navigation', { name });
const linksIn = (session: Session, group: string) =>
	session.root
		.all(
			Locator.inside(
				area('Menu'),
				Locator.inside(HtmlLocator.role('list', { name: group }), HtmlLocator.role('link'))
			)
		)
		.map(Locator.textOf);
const inPath = (target: Target) => Locator.inside(area('Breadcrumb'), target);

test('the menu shows the lists of a group under its name, for each person only their own', () =>
	run(
		Effect.gen(function* () {
			const { session: office } = yield* openStreet(OFFICE);
			yield* office.answered;
			yield* office.expect(Locator.inside(area('Menu'), Locator.text(GROUP))).toExist();
			expect(linksIn(office, GROUP)).toEqual(['Trees', 'Lamps']);
			const { session: reception } = yield* openStreet(RECEPTION);
			yield* reception.answered;
			expect(linksIn(reception, GROUP)).toEqual(['Trees']);
		})
	));

test('the path above a record names it and leads back to its list', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openStreet(OFFICE);
			yield* session.answered;
			yield* session
				.expect(inPath(HtmlLocator.role('link', { name: 'Streets' })))
				.toHaveAttribute('href', '/streets');
			yield* session.expect(inPath(Locator.attr('aria-current', 'page'))).toHaveText('Long Street');
		})
	));
