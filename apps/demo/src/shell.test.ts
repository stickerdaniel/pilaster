import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { personWith } from './ChoosePerson.ts';
import type { Person } from './directory.ts';
import { button } from './testing/app.ts';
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

const underTheMenu = (session: Session) => {
	const [sidebar = ''] = session.root.all(Locator.attr('id', 'sidebar')).map(Locator.textOf);
	return sidebar.split('Sign out')[1];
};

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

test('each person has their own links under their name, and a link without an address is left out', () =>
	run(
		Effect.gen(function* () {
			const linksOf = (id: string) =>
				id === OFFICE
					? [
							{ title: 'Trees', href: '/trees' },
							{ title: 'Town hall', href: 'https://town.example/' },
							{ title: 'Unsafe', href: 'javascript:alert(1)' },
							{ title: 'Lost', href: 'town' }
						]
					: [];
			const account = ({ id, name }: Person) => ({
				name,
				detail: '',
				links: linksOf(id)
			});
			const { session: office } = yield* openStreet(OFFICE, 'long', account);
			yield* office.answered;
			const itemsFor = Effect.fn(function* (session: Session, person: string) {
				yield* session.click(button(personWith(person).name));
				return session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf);
			});
			expect(yield* itemsFor(office, OFFICE)).toEqual([
				'Trees',
				'Town hall (opens in a new tab)',
				'Keys',
				'Sign out'
			]);
			const { session: reception } = yield* openStreet(RECEPTION, 'long', account);
			yield* reception.answered;
			expect(yield* itemsFor(reception, RECEPTION)).toEqual(['Keys', 'Sign out']);
		})
	));

test('every person reads the footer under their name, and an app without one shows no line there', () =>
	run(
		Effect.gen(function* () {
			for (const person of [OFFICE, RECEPTION]) {
				const { session } = yield* openStreet(person, 'long', undefined, 'Streets 4.2');
				yield* session.answered;
				expect(underTheMenu(session)).toBe('Streets 4.2');
			}
			const { session } = yield* openStreet(OFFICE);
			yield* session.answered;
			expect(underTheMenu(session)).toBe('');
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
