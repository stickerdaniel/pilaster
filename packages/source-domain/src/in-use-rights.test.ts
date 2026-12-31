import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
	eventOf,
	importRow,
	planned,
	plannedOnPostgres,
	refusal,
	sold,
	unfit,
	walk,
	type Client,
	type Planning
} from './testing/planning.ts';
import { startPostgres } from './testing/postgres.ts';

const plan = <A, E>(scenario: Parameters<typeof planned<A, E>>[0]) =>
	Effect.runPromise(planned(scenario));

const everything = { search: '', filters: {} } as const;
const byId = { sort: { by: 'id', descending: false } } as const;
const withAccount = { ...sold, pay: 'card', account: 'DE12' } as const;

const countingHidden = Effect.fn(function* ({ ada, as }: Planning) {
	const bo = yield* as('bo', 'see price', 'see seats', 'see pay', 'see account');
	const empty = { tickets: 'sold', seats: null, pay: null, account: '' } as const;
	const told = [];
	for (const [id, held] of [
		['one', { price: 12 }],
		['two', { price: 12, seats: 80 }],
		['four', { price: 12, seats: 80, pay: 'card', account: 'DE12' }]
	] as const) {
		yield* ada.CreateEvent({ ...empty, ...held, id, name: id });
		const change = { id, revision: 1, changes: { tickets: 'free' } } as const;
		told.push(yield* refusal(bo.UpdateEvent(change)));
	}
	return told;
});
const TOLD_ONCE = Array(3).fill(unfit([['tickets'], null]));

const free = (client: Client, revision = 1) =>
	client.UpdateEvent({ id: 'fair', revision, changes: { tickets: 'free' } });
const freeShow = (client: Client, revision = 1) =>
	client.UpdateShow({ id: 'gig', revision, changes: { tickets: 'free' } });

test('a person from whom the tickets are hidden reads no price, in the list, the search, the filter, the export and the history', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(withAccount);
			const { commits: atLeast } = yield* ada.UpdateEvent({
				id: 'fair',
				revision: 1,
				changes: { price: 15 }
			});
			const readBy = Effect.fn(function* (client: Client) {
				const page = yield* client.EventPage(
					{ ...everything, ...byId, take: 25, after: null },
					{ atLeast }
				);
				const found = yield* client.EventDetails({ id: 'fair' }, { atLeast });
				return {
					list: JSON.stringify(page).includes('"price":15'),
					record: found?.record.price,
					withheld: found?.withheld,
					history: found?.history.map(({ changes }) => changes.map(({ field }) => field)),
					found: yield* client.EventCount({ ...everything, search: 'DE12' })
				};
			});
			const bo = yield* as('bo', 'see tickets');
			expect(yield* readBy(ada)).toEqual({
				list: true,
				record: 15,
				withheld: [],
				history: [['price'], []],
				found: 1
			});
			expect(yield* readBy(bo)).toEqual({
				list: false,
				record: undefined,
				withheld: ['tickets', 'price', 'seats', 'pay', 'account', 'makerId'],
				history: [[], []],
				found: 0
			});
			const unseen = { _tag: 'FieldUnseen', field: 'price' };
			const byPrice = { search: '', filters: { price: [{ from: 1 }] } };
			expect(yield* refusal(bo.EventCount(byPrice))).toMatchObject(unseen);
			const written = { ...everything, ...byId, fields: ['name', 'price'], after: null } as const;
			expect(JSON.stringify(yield* ada.EventExport(written))).toContain('15');
			expect(yield* refusal(bo.EventExport(written))).toMatchObject(unseen);
		})
	));

test('a person who may not change the price cannot empty it through the tickets', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'write price');
			const made = yield* ada.CreateEvent(sold);
			expect(yield* refusal(free(bo))).toEqual(
				unfit([['tickets'], 'This would empty Price, and you may not change it.'])
			);
			expect((yield* eventOf(ada, made))?.price).toBe(12);
			const freed = yield* bo.FreeEvent({ id: 'fair' });
			expect((yield* eventOf(ada, freed))?.price).toBeNull();
		})
	));

test('a price that a rule closes while the tickets are free leaves with them', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateShow({ id: 'gig', name: 'Gig', tickets: 'sold', price: 12 });
			const { reply, commits } = yield* freeShow(ada);
			expect(reply.changed).toEqual(['tickets', 'price']);
			expect(
				(yield* ada.ShowDetails({ id: 'gig' }, { atLeast: commits }))?.record.price
			).toBeNull();
			yield* ada.UpdateShow({ id: 'gig', revision: 2, changes: { tickets: 'sold', price: 12 } });
			yield* ada.UpdateShow({ id: 'gig', revision: 3, changes: { tickets: 'free', price: null } });
		})
	));

test('an event whose rule closes a needed price while it is free is sold again in one command', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateShow({ id: 'gig', name: 'Gig', tickets: 'free' });
			const change = (changes: object) => ada.UpdateShow({ id: 'gig', revision: 1, changes });
			expect(yield* refusal(change({ price: 9 }))).toMatchObject({ _tag: 'FieldClosed' });
			expect(yield* refusal(change({ tickets: 'sold' }))).toEqual(
				unfit([['price'], 'Enter a price.'])
			);
			const { commits } = yield* change({ tickets: 'sold', price: 9 });
			expect((yield* ada.ShowDetails({ id: 'gig' }, { atLeast: commits }))?.record).toMatchObject({
				tickets: 'sold',
				price: 9
			});
		})
	));

test('a needed file that a rule closes while it is out of use is announced and saved', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'write trailer');
			yield* ada.CreateFilm({ id: 'noir', name: 'Noir', tickets: 'free' });
			const sell = (changes: object) =>
				ada.UpdateFilm({ id: 'noir', revision: 1, changes: { tickets: 'sold', ...changes } });
			expect(yield* refusal(sell({}))).toMatchObject(unfit([['trailer'], 'Choose a file.']));
			const clip = { type: 'video/mp4', size: 900 };
			const announced = { id: 'noir', field: 'trailer', ...clip } as const;
			expect(yield* refusal(bo.RequestFilmFile(announced))).toMatchObject({
				_tag: 'FieldClosed',
				field: 'trailer'
			});
			const { reply } = yield* ada.RequestFilmFile(announced);
			const trailer = { key: reply.key, name: 'noir.mp4', ...clip };
			expect(
				yield* refusal(ada.UpdateFilm({ id: 'noir', revision: 1, changes: { trailer } }))
			).toMatchObject({ _tag: 'FieldClosed', field: 'trailer' });
			const { commits } = yield* sell({ trailer });
			expect((yield* ada.FilmDetails({ id: 'noir' }, { atLeast: commits }))?.record).toMatchObject({
				tickets: 'sold',
				trailer
			});
		})
	));

test('an own command that takes the tickets and the price sells a show and frees it', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateShow({ id: 'gig', name: 'Gig', tickets: 'free' });
			const offer = (tickets: 'free' | 'sold', price: number | null) =>
				ada.OfferShow({ id: 'gig', tickets, price });
			const showOf = ({ commits: atLeast }: Effect.Success<ReturnType<typeof offer>>) =>
				Effect.map(ada.ShowDetails({ id: 'gig' }, { atLeast }), (found) => found?.record);
			expect(yield* refusal(offer('sold', null))).toEqual(unfit([['price'], 'Enter a price.']));
			expect(yield* showOf(yield* offer('sold', 9))).toMatchObject({ tickets: 'sold', price: 9 });
			expect(yield* showOf(yield* offer('free', null))).toMatchObject({
				tickets: 'free',
				price: null
			});
		})
	));

test('the same price beside free tickets is refused as out of use, and not as closed', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateShow({ id: 'gig', name: 'Gig', tickets: 'sold', price: 12 });
			const changes = { tickets: 'free', price: 12 } as const;
			expect(yield* refusal(ada.UpdateShow({ id: 'gig', revision: 1, changes }))).toEqual(
				unfit([['price'], 'Leave this empty. It is only used while Tickets is For sale.'])
			);
		})
	));

test('a person from whom it is hidden that a stand is paid sees no fee either', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'see paid');
			yield* ada.CreateEvent(sold);
			yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: false });
			const stand = { event: ['fair'], maker: ['acme'], paid: true, fee: 9 };
			const { commits: atLeast } = yield* ada.AddStand(stand);
			const found = yield* bo.StandDetails({ id: 'fair:acme' }, { atLeast });
			expect(found?.withheld).toEqual(['paid', 'fee']);
			expect(found?.record).not.toHaveProperty('fee');
		})
	));

test('a price that a rule closes while the tickets are free is not emptied over a newer one', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo');
			yield* ada.CreateShow({ id: 'gig', name: 'Gig', tickets: 'sold', price: 12 });
			yield* ada.UpdateShow({ id: 'gig', revision: 1, changes: { price: 15 } });
			expect(yield* refusal(freeShow(bo))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { price: 15 },
				changes: [{ field: 'price', by: 'Ada', revision: 2 }]
			});
		})
	));

test('a refusal through a chain stands at the field that the person sent', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'write account');
			yield* ada.CreateEvent(withAccount);
			const lost = 'This would empty Account, and you may not change it.';
			expect(yield* refusal(free(bo))).toEqual(unfit([['tickets'], lost]));
			expect(
				yield* refusal(bo.UpdateEvent({ id: 'fair', revision: 1, changes: { pay: 'cash' } }))
			).toEqual(unfit([['pay'], lost]));
		})
	));

test('a tour that a person would lose from sight is refused at the field that they sent', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'everywhere');
			const blind = yield* as('cyd', 'everywhere', 'see region', 'MayOpen');
			yield* ada.CreateTour({ ...walk, scope: 'regional', region: 'north' });
			for (const client of [bo, blind])
				expect(
					yield* refusal(
						client.UpdateTour({ id: 'walk', revision: 1, changes: { scope: 'national' } })
					)
				).toMatchObject({ _tag: 'RecordOutOfSight', fields: ['scope'] });
			expect(
				yield* refusal(bo.UpdateTour({ id: 'walk', revision: 1, changes: { region: 'south' } }))
			).toMatchObject({ _tag: 'RecordOutOfSight', fields: ['region'] });
		})
	));

test('a single hidden reference leaves with its deciding field, as it does by hand', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'secrets');
			yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: true });
			yield* ada.CreateEvent({ ...sold, makerId: 'acme' });
			const emptied = yield* bo.UpdateEvent({
				id: 'fair',
				revision: 1,
				changes: { makerId: null }
			});
			expect((yield* eventOf(ada, emptied))?.makerId).toBeNull();
			yield* ada.CreateEvent({ ...sold, id: 'show', name: 'Show', makerId: 'acme' });
			const freed = yield* bo.UpdateEvent({
				id: 'show',
				revision: 1,
				changes: { tickets: 'free' }
			});
			expect((yield* eventOf(ada, freed, 'show'))?.makerId).toBeNull();
			expect(JSON.stringify(freed.reply)).not.toContain('acme');
		})
	));

test('a person from whom the price is hidden is told that something does not fit, and no name', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'see price');
			yield* ada.CreateEvent(sold);
			expect(yield* refusal(free(bo))).toEqual(unfit([['tickets'], null]));
			const show = { id: 'show', name: 'Show' };
			expect(yield* refusal(bo.CreateEvent({ ...show, tickets: 'sold' }))).toEqual(
				unfit([[], null])
			);
			yield* ada.CreateEvent({ ...show, tickets: 'invited' });
			const freed = yield* bo.UpdateEvent({
				id: 'show',
				revision: 1,
				changes: { tickets: 'free' }
			});
			expect(freed.reply.changed).toEqual(['tickets']);
		})
	));

test('a refusal does not tell how many hidden fields have a value', () =>
	plan((planning) =>
		Effect.map(countingHidden(planning), (told) => expect(told).toEqual(TOLD_ONCE))
	));

test('a person who may write and not open an event is told about their own values alone, in a refusal, in changed and in ChangedMeanwhile', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo', 'MayOpen');
			const cyd = yield* as('cyd', 'MayOpen', 'write account');
			yield* ada.CreateEvent(withAccount);
			yield* ada.UpdateEvent({ id: 'fair', revision: 1, changes: { price: 15, seats: 90 } });
			expect(yield* refusal(free(bo))).toEqual({
				_tag: 'ChangedMeanwhile',
				record: {},
				changes: [{ field: 'tickets' }]
			});
			expect(yield* refusal(free(cyd, 2))).toEqual(unfit([['tickets'], null]));
			const { reply } = yield* free(bo, 2);
			expect(reply.changed).toEqual(['tickets']);
			const price = (changes: object) =>
				refusal(bo.UpdateEvent({ id: 'fair', revision: 3, changes }));
			expect(yield* price({ price: 5 })).toEqual(unfit([['price'], null]));
			expect(yield* price({ tickets: 'invited', price: 5 })).toEqual(
				unfit([['price'], 'Leave this empty. It is only used while Tickets is For sale.'])
			);
			expect(yield* price({ tickets: 'sold' })).toEqual(unfit([[], null]));
		})
	));

test('an import tells each person only what a change of their own would tell them', () =>
	plan((planning) =>
		Effect.gen(function* () {
			const { ada, as } = planning;
			const made = yield* ada.CreateEvent(sold);
			yield* ada.EventCount(everything, { atLeast: made.commits });
			const locked = yield* as('bo', 'write price');
			const hidden = yield* as('cyd', 'see price');
			const row = { name: 'Fair', tickets: 'free', price: 12 };
			expect(yield* importRow(planning, locked, row)).toMatchObject({
				reason: 'Tickets: This would empty Price, and you may not change it.',
				answer: { done: 0 }
			});
			expect(yield* importRow(planning, hidden, { name: 'Fair', tickets: 'free' })).toMatchObject({
				reason: 'Tickets: This does not fit with a value that you may not see.',
				answer: { done: 0 }
			});
		})
	));

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

test('the answer of a change in Postgres names the emptied fields for a person who may open the event', () =>
	Effect.runPromise(
		plannedOnPostgres(postgres, ({ ada, as }) =>
			Effect.gen(function* () {
				const bo = yield* as('bo', 'MayOpen');
				yield* ada.CreateEvent(sold);
				yield* ada.CreateEvent({ ...sold, id: 'show', name: 'Show' });
				expect((yield* free(ada)).reply.changed).toEqual(['tickets', 'price', 'seats']);
				const { reply } = yield* bo.UpdateEvent({
					id: 'show',
					revision: 1,
					changes: { tickets: 'free' }
				});
				expect(reply.changed).toEqual(['tickets']);
			})
		)
	));

test('a refusal in Postgres does not tell how many hidden fields have a value', () =>
	Effect.runPromise(
		plannedOnPostgres(postgres, (planning) =>
			Effect.map(countingHidden(planning), (told) => expect(told).toEqual(TOLD_ONCE))
		)
	));
