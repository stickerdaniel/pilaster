import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import { describe, expect, test } from 'vitest';
import type * as Admin from '#repo/core/internal';
import { Outings, PlanningApi } from './testing/events.ts';
import { planned, refusal, unfit, type Client } from './testing/planning.ts';

const plan = <A, E>(scenario: Parameters<typeof planned<A, E>>[0]) =>
	Effect.runPromise(planned(scenario));

const TRIP = 'It is only used while Kind is A trip or A camp.';
const HOUSE = `Leave this at In the house. ${TRIP}`;
const taught = { kind: 'lesson', place: 'house', covered: true, fee: 0, size: 'small' };
const trip = {
	id: 'walk',
	name: 'Walk',
	kind: 'trip',
	place: 'lake',
	covered: false,
	fee: 5,
	size: 'big'
} as const;

type Sent = Parameters<Client['CreateOuting']>[0];
type Commits = Effect.Success<ReturnType<Client['CreateOuting']>>['commits'];
const create = (client: Client, sent: object) => client.CreateOuting(sent as Sent);
const outingOf = (client: Client, { commits }: { readonly commits: Commits }) =>
	Effect.map(client.OutingDetails({ id: 'walk' }, { atLeast: commits }), (found) => found?.record);
const change = (client: Client, changes: object, revision = 1) =>
	client.UpdateOuting({ id: 'walk', revision, changes });

test('a trip that becomes a lesson gets each fixed value in the same change, and the answer names them', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			const changed = yield* change(ada, { kind: 'lesson' });
			expect(changed.reply.changed).toEqual(['kind', 'place', 'covered', 'fee', 'size']);
			expect(yield* outingOf(ada, changed)).toMatchObject({ ...taught, revision: 2 });
		})
	));

test('a saved change to a lesson tells the page each fixed value', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			const { saves } = Outings.update as unknown as Admin.AnyAction;
			const sent = { kind: 'lesson' };
			const { reply } = yield* change(ada, sent);
			expect(saves?.(reply as never, sent as never)).toEqual({
				id: 'walk',
				revision: 2,
				...taught
			});
		})
	));

test('a lesson takes its fixed values from a person who sends them, and no others', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const wrong = { place: 'lake', covered: false, fee: 5, size: 'small' };
			const refused = unfit(
				[['place'], HOUSE],
				[['covered'], `Leave this at Yes. ${TRIP}`],
				[['fee'], `Leave this at 0. ${TRIP}`]
			);
			expect(yield* refusal(create(ada, { ...trip, ...wrong, kind: 'lesson' }))).toEqual(refused);
			yield* create(ada, trip);
			expect(yield* refusal(change(ada, { kind: 'lesson', ...wrong }))).toEqual(refused);
			const changed = yield* change(ada, taught);
			expect(yield* outingOf(ada, changed)).toMatchObject(taught);
			expect(yield* refusal(change(ada, { place: 'town' }, 2))).toEqual(unfit([['place'], HOUSE]));
		})
	));

test('a new lesson needs none of its fixed values, and a new trip needs each', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const named = { id: 'walk', name: 'Walk' };
			expect(yield* refusal(create(ada, { ...named, kind: 'trip' }))).toEqual(
				unfit(
					[['place'], 'Choose a place.'],
					[['covered'], 'Choose a covered.'],
					[['fee'], 'Enter a fee.'],
					[['size'], 'Choose a size.']
				)
			);
			const bo = yield* as('bo', 'see fee');
			const unseen = { ...named, kind: 'trip', place: 'lake', covered: false };
			expect(yield* refusal(create(bo, unseen))).toEqual(
				unfit([[], null], [['size'], 'Choose a size.'])
			);
			const made = yield* create(ada, { ...named, kind: 'lesson' });
			expect(yield* outingOf(ada, made)).toMatchObject(taught);
		})
	));

test('a room follows the fixed place of a lesson, and leaves with another place', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const room = 'Attic';
			yield* create(ada, trip);
			expect(yield* refusal(change(ada, { room }))).toEqual(
				unfit([['room'], 'Leave this empty. It is only used while Place is In the house.'])
			);
			const lesson = yield* change(ada, { kind: 'lesson', room });
			expect(yield* outingOf(ada, lesson)).toMatchObject({ ...taught, room });
			const away = yield* change(ada, { kind: 'trip', place: 'lake' }, 2);
			expect(yield* outingOf(ada, away)).toMatchObject({ place: 'lake', room: null });
		})
	));

test('a plan that only a lesson takes is announced while the outing is a trip', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			const drawing = { type: 'image/png', size: 900 };
			const announced = { id: 'walk', field: 'plan', ...drawing } as const;
			const { reply } = yield* ada.RequestOutingFile(announced);
			const plan = { key: reply.key, name: 'plan.png', ...drawing };
			const changed = yield* change(ada, { kind: 'lesson', plan });
			expect(yield* outingOf(ada, changed)).toMatchObject({ place: 'house', plan });
		})
	));

test('a place that somebody changed meanwhile is not replaced without a question', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo');
			yield* create(ada, trip);
			yield* change(bo, { place: 'town' });
			expect(yield* refusal(change(ada, { kind: 'lesson' }))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { place: 'town' },
				changes: [{ field: 'place', by: 'Bo' }]
			});
		})
	));

describe('a person who may not change the place', () => {
	test('cannot change it through the kind', () =>
		plan(({ ada, as }) =>
			Effect.gen(function* () {
				const bo = yield* as('bo', 'write place');
				yield* create(ada, trip);
				expect(yield* refusal(change(bo, { kind: 'lesson' }))).toEqual(
					unfit([['kind'], 'This would set Place to In the house, and you may not change it.'])
				);
			})
		));

	test('makes a lesson, with the fixed place and without it', () =>
		plan(({ as }) =>
			Effect.gen(function* () {
				const bo = yield* as('bo', 'write place');
				yield* create(bo, { ...trip, ...taught });
				yield* create(bo, { id: 'talk', name: 'Talk', kind: 'lesson' });
				expect(yield* refusal(create(bo, { ...trip, id: 'swim' }))).toMatchObject({
					_tag: 'FieldClosed',
					field: 'place'
				});
			})
		));
});

test('an own command and a link set the fixed value too', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			expect(yield* outingOf(ada, yield* ada.TeachOuting({ id: 'walk' }))).toMatchObject(taught);
			yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: false });
			const ends = { outing: ['walk'], maker: ['acme'] };
			expect(yield* refusal(ada.AddHelp({ ...ends, paid: false, pay: 'half' }))).toEqual(
				unfit([['pay'], 'Leave this at Nothing. It is only used while Paid is Yes.'])
			);
			yield* ada.CreateMaker({ id: 'brio', name: 'Brio', secret: false });
			const unpaid = { outing: ['walk'], maker: ['brio'], paid: false } as const;
			const added = yield* ada.AddHelp(unpaid as unknown as typeof unpaid & { pay: 'none' });
			const helped = yield* ada.HelpDetails({ id: 'walk:brio' }, { atLeast: added.commits });
			expect(helped?.record).toMatchObject({ paid: false, pay: 'none' });
			yield* ada.AddHelp({ ...ends, paid: true, pay: 'half' });
			const id = 'walk:acme';
			const { commits: atLeast } = yield* ada.UpdateHelp({
				id,
				revision: 1,
				changes: { paid: false }
			});
			expect((yield* ada.HelpDetails({ id }, { atLeast }))?.record).toMatchObject({
				paid: false,
				pay: 'none'
			});
		})
	));

test('a person sends the fixed value for a field that closes in the same change', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: false });
			yield* ada.AddHelp({ outing: ['walk'], maker: ['acme'], paid: true, pay: 'half' });
			const id = 'walk:acme';
			const unpaid = (note: string) =>
				ada.UpdateHelp({ id, revision: 1, changes: { paid: false, note } });
			expect(yield* refusal(unpaid('By hand'))).toMatchObject({ _tag: 'FieldClosed' });
			const { commits: atLeast } = yield* unpaid('A gift');
			expect((yield* ada.HelpDetails({ id }, { atLeast }))?.record).toMatchObject({
				paid: false,
				note: 'A gift'
			});
		})
	));

test('a script brings a lesson with its fixed place or without one, and no other', () =>
	plan(({ bringOutings }) =>
		Effect.gen(function* () {
			const row = { createdAt: Date.UTC(2015, 2, 1), name: 'Walk', kind: 'lesson' };
			const rows = [
				{ ...row, id: 'without' },
				{ ...row, ...taught, id: 'fixed' },
				{ ...row, id: 'away', place: 'lake' },
				{ ...row, id: 'bare', kind: 'trip', covered: false, fee: 5 }
			];
			const left = [
				{ of: 'Outing', id: 'away', problems: [{ fields: ['place'], text: HOUSE }] },
				{
					of: 'Outing',
					id: 'bare',
					problems: [
						{ fields: ['place'], text: 'Choose a place.' },
						{ fields: ['size'], text: 'Choose a size.' }
					]
				}
			];
			expect(yield* bringOutings(rows)).toMatchObject({ brought: 2, left, differs: [] });
			expect(yield* bringOutings(rows)).toMatchObject({ brought: 0, left, differs: [] });
		})
	));

test('a script brings a link with the values that a person gets who adds it', () =>
	plan(({ ada, bringHelp }) =>
		Effect.gen(function* () {
			yield* create(ada, trip);
			for (const id of ['acme', 'brio', 'cord'])
				yield* ada.CreateMaker({ id, name: id, secret: false });
			const unpaid = { outing: 'walk', paid: false, pay: 'none' } as const;
			const added = yield* ada.AddHelp({ ...unpaid, outing: ['walk'], maker: ['acme'] });
			yield* bringHelp([
				{ ...unpaid, maker: 'brio' },
				{ ...unpaid, maker: 'cord', note: 'By hand' }
			]);
			const helped = (maker: string) =>
				Effect.map(
					ada
						.HelpDetails({ id: `walk:${maker}` }, { atLeast: added.commits })
						.pipe(Effect.repeat({ until: (found) => found !== null })),
					(found) => found?.record
				);
			const { paid, pay, note } = (yield* helped('acme')) ?? {};
			expect(note).toBe('A gift');
			expect(yield* helped('brio')).toMatchObject({ paid, pay, note });
			expect(yield* helped('cord')).toMatchObject({ paid, pay, note: 'By hand' });
		})
	));

test('an agent reads which value a field has while it is out of use', () => {
	const { tools } = toToolkit(PlanningApi, {
		expose: ['CreateOuting', 'UpdateOuting', 'AddHelp', 'UpdateHelp']
	}).toolkit;
	const said = Object.values(tools).map(({ description }) => description ?? '');
	for (const line of [
		'place is only used while kind is trip or camp, and is needed then. Otherwise it is "house".',
		'pay is only used while paid is true, and is needed then. Otherwise it is "none".',
		'note is only used while paid is true. Otherwise it is "A gift".'
	])
		expect(said.filter((each) => each.includes(line))).toHaveLength(2);
});
