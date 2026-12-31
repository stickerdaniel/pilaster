import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';
import { openVenue } from './testing/venue.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const RECEPTION = '10';
const HINGE = set.parts.find(({ name }) => name === 'Hinge')?.id ?? '';
const [target] = set.repairs.filter(({ archived, internal }) => !archived && !internal) as [
	(typeof set.repairs)[number]
];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const alert = HtmlLocator.role('alert');
const title = HtmlLocator.label('Title');
const parts = HtmlLocator.role('combobox', { name: 'Parts (optional)' });
const option = (name: string) => HtmlLocator.role('option', { name });
const textsOf = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const offered = (session: Session) => textsOf(session, HtmlLocator.role('option'));
const chips = (session: Session) =>
	textsOf(
		session,
		Locator.inside(Locator.attr('aria-label', 'Parts'), Locator.attr('data-slot', 'combobox-chip'))
	);
const highlighted = Locator.and(HtmlLocator.role('option'), Locator.attr('data-highlighted'));

const openRepair = Effect.fn(function* (person?: string, path = `/repairs/${target.id}/edit`) {
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { ...(person && { person }), url: path });
	yield* session.answered;
	return { ...demo, session };
});

const openLocation = Effect.gen(function* () {
	const venue = yield* openVenue;
	yield* venue.addLocation('annex', 'North Annex');
	const session = yield* visit('', {
		url: '/rooms/new',
		person: venue.idOf('office'),
		views: venue.views
	});
	yield* session.answered;
	const place = HtmlLocator.role('combobox', { name: 'Location (optional)' });
	const press = (target: Locator.Locator) =>
		Effect.andThen(session.click(target), session.answered);
	yield* press(place);
	yield* press(option('North Annex'));
	yield* venue.addLocation('port', 'Harbour');
	return { session, place, press };
});

test('a location that somebody adds meanwhile is there when a person opens the choice again', () =>
	run(
		Effect.gen(function* () {
			const { session, place, press } = yield* openLocation;
			yield* press(place);
			yield* session.expect(option('Harbour')).toExist();
			yield* session.expect(option('North Annex')).toHaveAttribute('aria-selected', 'true');
		})
	));

test('a location that somebody adds meanwhile is there when a person types its name', () =>
	run(
		Effect.gen(function* () {
			const { session, place, press } = yield* openLocation;
			yield* press(place);
			yield* session.type(HtmlLocator.label('Search location'), 'Harb');
			yield* session.wait('300 millis');
			yield* session.answered;
			yield* session.expect(option('Harbour')).toExist();
			yield* session.expect(option('North Annex')).toBeAbsent();
		})
	));

test('the former entries and the marked one stay until the new list is there', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* openRepair();
			const lamp = { id: 'lamp', name: 'Lamp', internal: false };
			const { commits: atLeast } = yield* client.CreatePart(lamp);
			yield* client.PartCount({ search: '', filters: {} }, { atLeast });
			yield* session.hold(['RepairChoices']);
			yield* session.click(parts);
			yield* session.press('ArrowDown');
			yield* session.press('ArrowDown');
			const former = offered(session);
			const [marked] = textsOf(session, highlighted);
			expect(former).toContain('Hinge');
			expect(former).not.toContain('Lamp');
			expect(marked).toBeTruthy();
			yield* session.answered;
			expect(offered(session).toSorted()).toEqual([...former, 'Lamp'].toSorted());
			expect(textsOf(session, highlighted)).toEqual([marked]);
		})
	));

test('a form asks for each list once until a person opens one, and then for that one again', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openRepair();
			const first = session.inputs('RepairChoices');
			expect(first.map(({ field }) => field).toSorted()).toEqual(['partIds', 'roomId', 'tags']);
			yield* session.click(parts);
			yield* session.answered;
			expect(session.inputs('RepairChoices')).toEqual(
				first.filter(({ field }) => field === 'partIds')
			);
		})
	));

test('a part that a person may see again is back when they open a choice, and its message goes', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* openRepair(RECEPTION);
			const hide = (internal: boolean, revision: number) =>
				Effect.flatMap(
					client.UpdatePart({ id: HINGE, revision, changes: { internal } }),
					({ commits: atLeast }) => client.PartCount({ search: '', filters: {} }, { atLeast })
				);
			yield* session.click(button('Remove Hinge'));
			yield* hide(true, 1);
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(alert).toHaveText(/You can no longer remove Hinge/);
			expect(chips(session)).toEqual(['Wood screws']);
			yield* hide(false, 2);
			yield* session.click(parts);
			yield* session.answered;
			expect(chips(session)).toEqual(['Hinge', 'Wood screws']);
			yield* session.expect(alert).toBeAbsent();
			expect(session.watched).toEqual([]);
		})
	));

test('what a person typed stays when the form reads again, and the focus stays in the choice', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* openRepair();
			yield* session.type(title, 'Mine');
			yield* client.UpdateRepair({ id: target.id, revision: 1, changes: { cost: 35 } });
			yield* session.focus(parts);
			yield* session.type(parts, 'fus');
			yield* session.answered;
			yield* session.expect(title).toHaveValue('Mine');
			yield* session.expect(HtmlLocator.label('Cost in coins (optional)')).toHaveValue('35');
			yield* session.expect(parts).toHaveValue('fus');
			yield* session.expect(parts).toBeFocused();
			expect(offered(session)).toEqual(['Fuse', 'New part “fus”']);
			yield* session.press('Enter');
			expect(chips(session)).toContain('Fuse');
			expect(session.watched).toEqual([]);
		})
	));

test.each<[string, (session: Session) => Effect.Effect<unknown, unknown>]>([
	['hears of it', ({ streamed }) => streamed],
	[
		'reads it when a person opens a choice',
		(session) => Effect.andThen(session.click(parts), session.answered)
	]
])(
	'a change by somebody else stands at the field that a person changed, when the form %s',
	(_, learns) =>
		run(
			Effect.gen(function* () {
				const { client, session } = yield* openRepair();
				yield* session.type(title, 'Mine');
				yield* session.expect(Locator.text(`Was ${target.title}`)).toExist();
				const changes = { title: 'Theirs' };
				yield* client.UpdateRepair({ id: target.id, revision: 1, changes });
				yield* learns(session);
				yield* session.expect(Locator.text('Was Theirs')).toExist();
				yield* session.expect(title).toHaveValue('Mine');
			})
		)
);

test('the form of a new record reads no record when a person opens a choice', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openRepair(undefined, '/repairs/new');
			yield* session.click(parts);
			yield* session.answered;
			yield* session.expect(option('Hinge')).toExist();
			expect(session.commandIds('RepairDetails')).toEqual([]);
			expect(session.commandIds('RepairChoices')).toHaveLength(4);
		})
	));

test('a tag that somebody uses meanwhile is there when a person opens the tags again', () =>
	run(
		Effect.gen(function* () {
			const { client, session } = yield* openRepair();
			const tags = HtmlLocator.role('combobox', { name: 'Tags (optional)' });
			const { commits: atLeast } = yield* client.UpdateRepair({
				id: set.repairs.find(({ id, archived }) => !archived && id !== target.id)?.id ?? '',
				revision: 1,
				changes: { tags: ['draughty'] }
			});
			yield* client.RepairCount({ search: '', filters: {} }, { atLeast });
			yield* session.click(tags);
			yield* session.answered;
			yield* session.expect(option('draughty')).toExist();
		})
	));
