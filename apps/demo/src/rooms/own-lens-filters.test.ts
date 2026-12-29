import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { button, visit } from '../testing/app.ts';
import { readsWith, sourceOf } from '../testing/street.ts';

const Box = Schema.Struct({ id: Schema.String, name: Schema.String });
const toBox = Schema.String.pipe(Admin.refersTo(() => Box));
const Trip = Schema.Struct({
	id: Schema.String,
	boxId: toBox,
	nextId: toBox,
	senderId: toBox,
	weight: Schema.Int,
	day: Schema.String.annotate({ admin: { kind: 'date' } }),
	leaves: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	note: Schema.String,
	fragile: Schema.Boolean,
	oversized: Schema.Boolean
});

const { record, choices, ...reads } = readsWith(MayOpenRooms);
const options = {
	schema: Trip,
	reads,
	record: { of: Box, by: 'boxId' },
	list: ['nextId', 'senderId', 'weight'],
	sort: { by: 'id' },
	filters: ['nextId', 'weight', 'day', 'leaves', 'note', 'fragile', 'oversized'],
	filterGroups: { Handling: ['fragile', 'oversized'] }
} as const;
class Trips extends Admin.Lens('Trips', options) {}
const resource = {
	noun: { one: 'box', other: 'boxes' },
	schema: Box,
	right: MayOpenRooms,
	reads: { ...reads, record, choices },
	title: 'name'
} as const;
class Boxes extends Admin.Resource('Boxes', { ...resource, lenses: [Trips] }) {}
class TripAdmin extends Admin.Panel('TripAdmin', {
	serves: { commands: [] },
	resources: [Boxes]
}) {}

const trip = {
	id: 't-1',
	boxId: 'oak',
	nextId: 'elm',
	senderId: 'ash',
	weight: 12,
	day: '2026-03-29',
	leaves: Date.UTC(2026, 2, 29, 9),
	note: '50 % off',
	fragile: true,
	oversized: false
};

const openTrips = Effect.fn(function* (url: string) {
	const sent: Record<'list' | 'total' | 'lastPage', unknown> = {
		list: undefined,
		total: undefined,
		lastPage: undefined
	};
	const answers =
		<A>(read: keyof typeof sent, answer: A) =>
		({ filters }: { readonly filters: unknown }) =>
			Effect.sync(() => {
				sent[read] = filters;
				return answer;
			});
	const labels: Readonly<Record<string, string>> = {
		boxId: 'Oak',
		nextId: 'Elm',
		senderId: 'Ash'
	};
	const session = yield* visit('', {
		url,
		measured: true,
		views: pagesOf(TripAdmin, {
			title: 'Trips',
			fieldTypes,
			person: personWith,
			holds,
			account: ({ name }) => ({ name, detail: '' }),
			sources: Layer.merge(
				Layer.succeed(queriesOf(Boxes).Source, sourceOf('Boxes', [{ id: 'oak', name: 'Oak' }], [])),
				Layer.succeed(Trips.Source, {
					list: answers('list', {
						entries: [{ record: trip, labels, available: {} }],
						previous: null,
						before: null,
						next: null
					}),
					total: answers('total', 60),
					lastPage: answers('lastPage', null)
				})
			)
		})
	});
	yield* session.answered;
	return { session, sent };
});
type Session = Effect.Success<ReturnType<typeof openTrips>>['session'];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
afterEach(() => {
	vi.unstubAllEnvs();
});

const option = (name: string) => HtmlLocator.role('option', { name });
const inEditor = (target: Locator.Locator) => Locator.inside(HtmlLocator.role('dialog'), target);
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const type = Effect.fn(function* (session: Session, label: string, text: string) {
	yield* session.type(inEditor(HtmlLocator.label(label)), text);
	yield* session.wait('300 millis');
	yield* session.answered;
});
const answer = (field: string, text: string) =>
	Locator.inside(
		HtmlLocator.role('radiogroup', { name: field }),
		HtmlLocator.role('radio', { name: text })
	);
const addressOf = ({ history }: Session) => history.current().url;

test('the button offers the filters of a lens with rows of its own, and each of its queries gets them', () =>
	run(
		Effect.gen(function* () {
			vi.stubEnv('TZ', 'Europe/Berlin');
			const { session, sent } = yield* openTrips('/trips');
			yield* press(session, button('Filter'));
			expect(session.root.all(HtmlLocator.role('option')).map(Locator.textOf)).toEqual([
				'Weight',
				'Day',
				'Leaves',
				'Note',
				'Handling'
			]);
			yield* press(session, option('Weight'));
			yield* type(session, 'At least', '10');
			for (const [title, label, text] of [
				['Day', 'From', '2026-03-29'],
				['Leaves', 'To', '2026-03-29'],
				['Note', 'Contains', '50 % off']
			] as const) {
				yield* press(session, button('Filter'));
				yield* press(session, option(title));
				yield* type(session, label, text);
			}
			yield* press(session, button('Filter'));
			yield* press(session, option('Handling'));
			yield* press(session, answer('Fragile', 'Yes'));
			yield* press(session, answer('Oversized', 'No'));
			yield* session.expect(button('Handling: Fragile, not oversized')).toExist();
			const filters = {
				weight: [{ from: 10 }],
				day: [{ from: '2026-03-29' }],
				leaves: [{ to: Date.parse('2026-03-29T21:59:59.999Z') }],
				note: [{ contains: '50 % off' }],
				fragile: [true],
				oversized: [false]
			};
			expect(sent).toEqual({ list: filters, total: filters, lastPage: filters });
		})
	));

test('the menu of a row limits the list by a relation that the lens names, and by no other', () =>
	run(
		Effect.gen(function* () {
			const stranger = yield* openTrips('/trips?senderId=ash');
			expect(stranger.sent.list).toEqual({});
			const { session, sent } = yield* openTrips('/trips');
			yield* press(session, button('Actions for Oak'));
			const items = session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf);
			expect(items).toEqual(['Only Elm']);
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Only Elm' }));
			expect(addressOf(session)).toBe('/trips?nextId=elm');
			expect(sent.total).toEqual({ nextId: ['elm'] });
			yield* press(session, button('Next: Elm'));
			expect(session.root.all(HtmlLocator.role('option')).map(Locator.textOf)).toEqual(['Elm']);
			yield* press(session, option('Elm'));
			expect(addressOf(session)).toBe('/trips');
			expect(sent.total).toEqual({});
		})
	));

test.each<[string, { readonly Handling: never[] }, string]>([
	[
		'is no filter',
		{ Handling: ['fragile', 'senderId'] as never[] },
		'senderId of Trips is in a group'
	],
	[
		'is no yes or no',
		{ Handling: ['fragile', 'weight'] as never[] },
		'The filter weight of Trips is no yes'
	]
])('the start refuses a group with a field that %s', (_, filterGroups, mistake) => {
	const Declared = Admin.Lens('Trips', {
		...options,
		filterGroups: filterGroups
	});
	expect(() =>
		Admin.Panel('Declared', {
			serves: { commands: [] },
			resources: [Admin.Resource('Boxes', { ...resource, lenses: [Declared] })]
		})
	).toThrow(mistake);
});
