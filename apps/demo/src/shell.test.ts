import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { personWith } from './ChoosePerson.ts';
import type { Person } from './directory.ts';
import { button } from './testing/app.ts';
import { openStreet } from './testing/open-street.ts';

const OFFICE = '1';
const RECEPTION = '10';
const GROUP = 'Along the road';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const opens = Effect.fn(function* (
	person: string,
	store: KeyValueStore.KeyValueStore,
	url = '/streets'
) {
	const { session } = yield* openStreet(person, 'long', undefined, undefined, { store, url });
	yield* session.answered;
	return session;
});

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
const inMenu = (session: Session) =>
	session.root.all(Locator.inside(area('Menu'), HtmlLocator.role('link'))).map(Locator.textOf);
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

test('a group that a person folds hides its lists, and is folded after a reload for this person alone', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const first = yield* opens(OFFICE, store);
			yield* first.expect(button(GROUP)).toHaveAttribute('aria-expanded', 'true');
			yield* first.click(button(GROUP));
			yield* first.expect(button(GROUP)).toHaveAttribute('aria-expanded', 'false');
			expect(inMenu(first)).toEqual(['Streets', 'Shops']);

			const again = yield* opens(OFFICE, store);
			expect(inMenu(again)).toEqual(['Streets', 'Shops']);
			const other = yield* opens(RECEPTION, store);
			expect(inMenu(other)).toEqual(['Streets', 'Shops', 'Trees']);

			yield* again.click(button(GROUP));
			expect(inMenu(yield* opens(OFFICE, store))).toEqual(['Streets', 'Shops', 'Trees', 'Lamps']);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('the open list stays in sight under its folded group', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(OFFICE, yield* KeyValueStore.KeyValueStore, '/trees');
			yield* session.click(button(GROUP));
			expect(linksIn(session, GROUP)).toEqual(['Trees']);
			yield* session.follow('/lamps');
			yield* session.answered;
			expect(linksIn(session, GROUP)).toEqual(['Lamps']);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('the narrowed sidebar has each list by its name, also those of a folded group', () =>
	run(
		Effect.gen(function* () {
			const session = yield* opens(OFFICE, yield* KeyValueStore.KeyValueStore);
			yield* session.click(button(GROUP));
			yield* session.click(button('Toggle sidebar'));
			expect(inMenu(session)).toEqual(['Streets', 'Shops', 'Trees', 'Lamps']);
			yield* session.expect(button(GROUP)).toBeAbsent();
			yield* session.click(button('Toggle sidebar'));
			expect(inMenu(session)).toEqual(['Streets', 'Shops']);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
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
