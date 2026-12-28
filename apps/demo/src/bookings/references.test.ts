import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test } from 'vitest';
import { generateFixtures, type TeamBooking } from '../fixtures.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const some = { ...set, bookings: set.bookings.slice(0, 60) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const { access } = Repairs;
const define = (changes: object) => Object.assign(Object.getPrototypeOf(Repairs), changes);
afterEach(() => void define({ access }));

const [first] = some.bookings as [(typeof some.bookings)[number]];
const room = set.rooms.find(({ id }) => id === first.roomId)?.name ?? '';
const person = set.persons.find(({ id }) => id === first.personId)?.name ?? '';
const idsWith = (field: 'roomId' | 'personId' | 'teamId') =>
	some.bookings.filter((booking) => booking[field] === first[field]).map(({ id }) => id);
const totalOf = (count: number) => Locator.text(`${count} bookings`);

test.each(['roomId', 'personId', 'teamId'] as const)(
	'an address with a %s lists the bookings of that record alone',
	(field) =>
		run(
			Effect.gen(function* () {
				const { url } = yield* startDemo(some);
				const list = yield* visit(url, { url: `/bookings?${field}=${first[field]}` });
				yield* list.answered;
				expect(list.codes()).toEqual(idsWith(field).slice(0, 25));
				yield* list.expect(totalOf(idsWith(field).length)).toExist();
			})
		)
);

test('the list names the record it is limited to, and one press removes that limit alone', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const list = yield* visit(url, {
				url: `/bookings?roomId=${first.roomId}&personId=${first.personId}`
			});
			yield* list.answered;
			yield* list.click(button(`Remove the filter Person: ${person}`));
			yield* list.answered;
			expect(list.history.current().url).toBe(`/bookings?roomId=${first.roomId}`);
			expect(list.codes()).toEqual(idsWith('roomId').slice(0, 25));
			yield* list.expect(button(`Remove the filter Person: ${person}`)).toBeAbsent();

			yield* list.click(button(`Remove the filter Room: ${room}`));
			yield* list.answered;
			expect(list.history.current().url).toBe('/bookings');
			yield* list.expect(totalOf(some.bookings.length)).toExist();
		})
	));

test('the name of the record stays when another filter leaves no booking', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const list = yield* visit(url, {
				url: `/bookings?search=nobody+has+this&roomId=${first.roomId}`
			});
			yield* list.answered;
			expect(list.rows()).toEqual(['No results.']);
			yield* list.expect(button(`Remove the filter Room: ${room}`)).toExist();
			yield* list.click(button('Clear'));
			yield* list.answered;
			expect(list.history.current().url).toBe('/bookings?search=nobody+has+this');
		})
	));

test('a member who names another person in the address sees none of their bookings', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const [own, other] = ['6', '9'].map((id) =>
				some.bookings.filter(({ personId }) => personId === id)
			);
			expect(own?.length).toBeGreaterThan(0);
			expect(other?.length).toBeGreaterThan(0);
			const list = yield* visit(url, { person: '6', url: '/bookings?personId=9' });
			yield* list.answered;
			expect(list.rows()).toEqual(['No results.']);
			yield* list.expect(HtmlLocator.role('alert')).toBeAbsent();
		})
	));

test('an address with an empty value lists the records without that one, alone and beside others', () =>
	run(
		Effect.gen(function* () {
			const [alone, other] = set.bookings as [TeamBooking, TeamBooking];
			const bookings = [
				{ ...alone, teamId: null },
				{ ...other, status: 'declined' as const },
				...some.bookings.slice(2, 12)
			];
			const team = set.teams.find(({ id }) => id === other.teamId)?.name;
			const { url } = yield* startDemo({ ...set, bookings });
			for (const [address, limit, wanted] of [
				['teamId=', 'Team: none', bookings.slice(0, 1)],
				[
					`teamId=${other.teamId}&teamId=`,
					`Team: ${team}, none`,
					bookings.filter(({ teamId }) => teamId === null || teamId === other.teamId)
				]
			] as const) {
				const list = yield* visit(url, { url: `/bookings?${address}` });
				yield* list.answered;
				expect(list.history.current().url).toBe(`/bookings?${address}`);
				expect(list.codes()).toEqual(wanted.map(({ id }) => id));
				yield* list.expect(button(`Remove the filter ${limit}`)).toExist();
			}
			const statuses = ['requested', 'declined'];
			const list = yield* visit(url, { url: '/bookings?status=requested&status=declined' });
			yield* list.answered;
			expect(list.codes()).toEqual(
				bookings.filter(({ status }) => statuses.includes(status)).map(({ id }) => id)
			);
			yield* list
				.expect(HtmlLocator.role('combobox', { name: 'Status' }))
				.toHaveText('Requested, Declined');
		})
	));

test('the menu of a row limits the list to one of its related records', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const list = yield* visit(url, {
				person: '6',
				url: '/bookings?status=requested&page_size=50'
			});
			yield* list.answered;
			const booking = some.bookings.find(({ id }) => id === list.codes()[0]);
			const roomOf = set.rooms.find(({ id }) => id === booking?.roomId);
			yield* list.click(button(`Actions for ${booking?.code}`));
			yield* list.expect(HtmlLocator.role('separator')).toHaveCount(1);
			yield* list.click(HtmlLocator.role('menuitem', { name: `Only ${roomOf?.name}` }));
			yield* list.answered;
			expect(list.history.current().url).toBe(
				`/bookings?status=requested&roomId=${roomOf?.id}&page_size=50`
			);
			expect(list.codes()).toEqual(
				some.bookings
					.filter(
						({ status, roomId, personId }) =>
							status === 'requested' && roomId === roomOf?.id && personId === '6'
					)
					.map(({ id }) => id)
			);
			yield* list.click(button(`Actions for ${booking?.code}`));
			yield* list
				.expect(HtmlLocator.role('menuitem', { name: `Only ${roomOf?.name}` }))
				.toBeAbsent();
		})
	));

test('an address with a record that a rule hides opens the whole list', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(some);
			const list = yield* visit(url, { url: '/repairs?roomId=2' });
			yield* list.answered;
			expect(list.history.current().url).toBe('/repairs?roomId=2');
			define({ access: { roomId: { hidden: () => true } } });
			yield* list.follow('/repairs?roomId=3');
			yield* list.answered;
			expect(list.history.current().url).toBe('/repairs');
			yield* list.expect(HtmlLocator.role('button', { name: /^Remove the filter/ })).toBeAbsent();
			expect(list.rows()).toHaveLength(25);
		})
	));
