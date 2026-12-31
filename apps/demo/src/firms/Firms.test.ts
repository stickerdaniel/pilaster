import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { Records } from '../records.ts';
import { visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { FirmRecord } from './firm.ts';
import { Firms } from './Firms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), firms: set.firms.slice(0, 2) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const { lenses } = Firms;
const define = (changes: object) => Object.assign(Object.getPrototypeOf(Firms), changes);
afterEach(() => void define({ lenses }));

const created = Locator.inside(
	Locator.tag('thead'),
	HtmlLocator.role('button', { name: /^Created/ })
);
const namesIn = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')))
		.map(Locator.textOf);
const firm = (id: string, name: string) => ({ id, name, city: 'Lisbon', contact: null });

test('a list with the newest on top starts there, says when, and turns round at a press', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			yield* client.CreateFirm(firm('a', 'Amber Glass'));
			yield* Effect.sleep('5 millis');
			const { commits: atLeast } = yield* client.CreateFirm(firm('b', 'Beacon Lifts'));
			yield* client.FirmDetails({ id: 'b' }, { atLeast });
			const session = yield* visit(url, { url: '/firms' });
			yield* session.answered;
			expect(namesIn(session).slice(0, 2)).toEqual(['Beacon Lifts', 'Amber Glass']);
			const [row] = session.root.all(Locator.inside(Locator.tag('tbody'), Locator.tag('tr')));
			expect(row && Locator.textOf(row)).toMatch(/now|second/);
			yield* Effect.andThen(session.click(created), session.answered);
			expect(namesIn(session).slice(-2)).toEqual(['Amber Glass', 'Beacon Lifts']);
		})
	));

test('a lens without an order starts in the order of its resource', () =>
	run(
		Effect.gen(function* () {
			class Abroad extends Records.Lens('Abroad', {
				from: FirmRecord,
				where: () => ({ city: 'Lisbon' })
			}) {}
			class ByName extends Records.Lens('ByName', {
				from: FirmRecord,
				where: () => ({ city: 'Lisbon' }),
				sort: { by: 'name' }
			}) {}
			define({ lenses: [Abroad, ByName] });
			const { url } = yield* startDemo(few);
			const orderOf = Effect.fn(function* (page: string) {
				const session = yield* visit(url, { url: page, views: pagesWith({}) });
				yield* session.answered;
				return [...new Set(session.inputs('FirmPage').map(({ sort }) => JSON.stringify(sort)))];
			});
			expect(yield* orderOf('/abroad')).toEqual(['{"by":"createdAt","descending":true}']);
			expect(yield* orderOf('/by-name')).toEqual(['{"by":"name","descending":false}']);
		})
	));
