import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { describe, expect, test } from 'vitest';
import type * as Admin from '#repo/core/internal';
import { Events, PlanningApi } from './testing/events.ts';
import { eventOf, importRow, planned, refusal, sold, unfit, walk } from './testing/planning.ts';
import { NOTHING } from './testing/tools.ts';

const plan = <A, E>(scenario: Parameters<typeof planned<A, E>>[0]) =>
	Effect.runPromise(planned(scenario));

const EMPTY = 'Leave this empty. It is only used while Tickets is For sale.';
const nothing = { price: null, seats: null, pay: null, account: '', makerId: null };

test('a price for a free event is refused at the price, on a create and on an update', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const priced = { id: 'fair', name: 'Fair', tickets: 'free', price: 12 } as const;
			expect(yield* refusal(ada.CreateEvent(priced))).toEqual(unfit([['price'], EMPTY]));
			const made = yield* ada.CreateEvent({ ...priced, price: null });
			const change = (changes: object) => ada.UpdateEvent({ id: 'fair', revision: 1, changes });
			expect(yield* refusal(change({ price: 12 }))).toEqual(unfit([['price'], EMPTY]));
			expect(yield* refusal(change({ tickets: 'invited', seats: 5 }))).toEqual(
				unfit([['seats'], EMPTY])
			);
			expect(yield* eventOf(ada, made)).toMatchObject({
				...nothing,
				tickets: 'free',
				revision: 1
			});
		})
	));

test('a change to free with an empty price is accepted, and one with a price is refused', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const change = (price: number | null) =>
				ada.UpdateEvent({ id: 'fair', revision: 1, changes: { tickets: 'free', price } });
			for (const price of [15, 12])
				expect(yield* refusal(change(price))).toEqual(unfit([['price'], EMPTY]));
			const freed = yield* change(null);
			expect(yield* eventOf(ada, freed)).toMatchObject(nothing);
		})
	));

test('an event for sale without a price is refused at the price', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const lacking = unfit([['price'], 'Enter a price.']);
			const { price, ...unpriced } = sold;
			expect(yield* refusal(ada.CreateEvent(unpriced))).toEqual(lacking);
			yield* ada.CreateEvent({ id: 'fair', name: 'Fair', tickets: 'free' });
			const sell = (changes: object) =>
				ada.UpdateEvent({ id: 'fair', revision: 1, changes: { tickets: 'sold', ...changes } });
			expect(yield* refusal(sell({}))).toEqual(lacking);
			yield* sell({ price });
			expect(
				yield* refusal(ada.UpdateEvent({ id: 'fair', revision: 2, changes: { price: null } }))
			).toEqual(lacking);
		})
	));

test('a change to free empties the price and the seats in one event, and names all three', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const freed = yield* ada.UpdateEvent({
				id: 'fair',
				revision: 1,
				changes: { tickets: 'free' }
			});
			expect(freed.reply).toEqual({
				record: { id: 'fair', revision: 2 },
				changed: ['tickets', 'price', 'seats']
			});
			expect(yield* eventOf(ada, freed)).toMatchObject({
				...nothing,
				tickets: 'free',
				revision: 2
			});
			const found = yield* ada.EventDetails({ id: 'fair' });
			expect(found?.history.map(({ changes }) => changes.map(({ field }) => field))).toEqual([
				['tickets', 'price', 'seats'],
				[]
			]);
		})
	));

test('a saved change to free tells the page that the price and the seats are empty', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const { saves } = Events.update as unknown as Admin.AnyAction;
			const sent = { tickets: 'free' } as const;
			const { reply } = yield* ada.UpdateEvent({ id: 'fair', revision: 1, changes: sent });
			expect(saves?.(reply as never, sent as never)).toEqual({
				id: 'fair',
				revision: 2,
				tickets: 'free',
				price: null,
				seats: null
			});
		})
	));

describe.each(['', '  '])('a text of %j', (blank) => {
	const lacking = unfit([['region'], 'Enter a region.']);

	test('does not fill in a needed field', () =>
		plan(({ ada }) =>
			Effect.gen(function* () {
				const regional = { ...walk, scope: 'regional' } as const;
				expect(yield* refusal(ada.CreateTour({ ...regional, region: blank }))).toEqual(lacking);
				yield* ada.CreateTour({ ...regional, region: 'north' });
				const changes = { region: blank };
				expect(yield* refusal(ada.UpdateTour({ id: 'walk', revision: 1, changes }))).toEqual(
					lacking
				);
			})
		));

	test('is an empty value for a field out of use', () =>
		plan(({ ada }) =>
			Effect.gen(function* () {
				const values = { region: blank, guide: { en: blank, de: blank } };
				const empty = { region: null, guide: { en: '', de: '' } };
				const tourOf = ({ commits: atLeast }: Effect.Success<ReturnType<typeof ada.CreateTour>>) =>
					Effect.map(ada.TourDetails({ id: 'walk' }, { atLeast }), (found) => found?.record);
				const made = yield* ada.CreateTour({ ...walk, scope: 'national', ...values });
				expect(yield* tourOf(made)).toMatchObject(empty);
				const { reply } = yield* ada.UpdateTour({ id: 'walk', revision: 1, changes: values });
				expect(reply).toEqual({ record: null, changed: [] });
			})
		));
});

test('a new event that is free starts without the default of its seats', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const free = yield* ada.CreateEvent({ id: 'fair', name: 'Fair', tickets: 'free' });
			const show = yield* ada.CreateEvent({ id: 'show', name: 'Show', tickets: 'sold', price: 5 });
			expect((yield* eventOf(ada, free))?.seats).toBeNull();
			expect((yield* eventOf(ada, show, 'show'))?.seats).toBe(50);
		})
	));

describe('an event from before the word', () => {
	const leftover = { id: 'fair', tickets: 'free', price: 12, seats: 80 } as const;

	test('an old event with a price out of use can still change its name', () =>
		plan(({ ada, heldBefore }) =>
			Effect.gen(function* () {
				yield* heldBefore(leftover);
				const named = yield* ada.UpdateEvent({
					id: 'fair',
					revision: 1,
					changes: { name: 'Market', price: 12 }
				});
				expect(named.reply.changed).toEqual(['name']);
				expect(yield* eventOf(ada, named)).toMatchObject({ name: 'Market', price: 12, seats: 80 });
			})
		));

	test('an old event that lacks a needed price can still change its name', () =>
		plan(({ ada, heldBefore }) =>
			Effect.gen(function* () {
				yield* heldBefore({ id: 'fair', tickets: 'sold' });
				const named = yield* ada.UpdateEvent({
					id: 'fair',
					revision: 1,
					changes: { name: 'Market' }
				});
				expect(yield* eventOf(ada, named)).toMatchObject({ name: 'Market', price: null });
			})
		));

	test('the first change of the tickets empties a price from before the word', () =>
		plan(({ ada, heldBefore }) =>
			Effect.gen(function* () {
				yield* heldBefore(leftover);
				const invited = yield* ada.UpdateEvent({
					id: 'fair',
					revision: 1,
					changes: { tickets: 'invited' }
				});
				expect(yield* eventOf(ada, invited)).toMatchObject({ ...nothing, tickets: 'invited' });
			})
		));

	test('an archived event with a price out of use can be restored', () =>
		plan(({ ada, heldBefore }) =>
			Effect.gen(function* () {
				yield* heldBefore(leftover);
				yield* heldBefore({ id: 'show', tickets: 'sold' });
				for (const [id, price] of [
					['fair', 12],
					['show', null]
				] as const) {
					yield* ada.ArchiveEvent({ id });
					const restored = yield* ada.RestoreEvent({ id });
					expect(yield* eventOf(ada, restored, id)).toMatchObject({ price, archived: false });
				}
			})
		));
});

test('a chain empties the field at its end', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent({ ...sold, pay: 'card', account: 'DE12' });
			const freed = yield* ada.UpdateEvent({
				id: 'fair',
				revision: 1,
				changes: { tickets: 'free' }
			});
			expect(freed.reply.changed).toEqual(['tickets', 'price', 'seats', 'pay', 'account']);
			expect(yield* eventOf(ada, freed)).toMatchObject(nothing);
		})
	));

test('an own command is held to the same rule, and a run leaves out each event that it refuses', () =>
	plan(({ ada, ended }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const open = yield* ada.CreateEvent({ id: 'open', name: 'Open', tickets: 'free' });
			expect(yield* refusal(ada.PriceEvent({ id: 'open', to: 3 }))).toEqual(
				unfit([['price'], EMPTY])
			);
			yield* eventOf(ada, open, 'open');
			yield* ada.PriceEventOnMany({ id: 'run', chosen: { ids: ['fair', 'open'] }, to: 3 });
			expect(yield* ended('run')).toMatchObject({
				done: 1,
				leftOut: [{ outcome: 'refused', count: 1 }]
			});
			expect((yield* eventOf(ada, open))?.price).toBe(3);
			expect((yield* eventOf(ada, open, 'open'))?.price).toBeNull();
		})
	));

test('a run that frees many events empties the price of each', () =>
	plan(({ ada, ended }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const show = yield* ada.CreateEvent({ ...sold, id: 'show', name: 'Show' });
			yield* eventOf(ada, show, 'show');
			yield* ada.FreeEventOnMany({ id: 'run', chosen: { ids: ['fair', 'show'] } });
			expect(yield* ended('run')).toMatchObject({ done: 2, leftOut: [] });
			for (const id of ['fair', 'show'])
				expect((yield* ada.EventDetails({ id }))?.record).toMatchObject({
					...nothing,
					tickets: 'free'
				});
		})
	));

test('a command empties a locked reason when it starts a coupon again', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateCoupon({ id: 'spring', name: 'Spring' });
			const stopped = yield* ada.StopCoupon({ id: 'spring', why: 'Over' });
			const coupon = (atLeast: typeof stopped.commits) =>
				ada.CouponDetails({ id: 'spring' }, { atLeast });
			expect((yield* coupon(stopped.commits))?.record).toMatchObject({
				state: 'stopped',
				reason: 'Over'
			});
			const started = yield* ada.StartCoupon({ id: 'spring' });
			expect((yield* coupon(started.commits))?.record).toMatchObject({
				state: 'active',
				reason: null
			});
		})
	));

test('an own command that answers the whole record empties the price', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			const freed = yield* ada.FreeEvent({ id: 'fair' });
			expect(yield* eventOf(ada, freed)).toMatchObject({ ...nothing, tickets: 'free' });
		})
	));

test('an import leaves out a price for a free event, and says so in the check already', () =>
	plan((planning) =>
		Effect.gen(function* () {
			const { ada } = planning;
			const row = { name: 'Fair', tickets: 'free', price: 12 };
			expect(yield* importRow(planning, ada, row)).toMatchObject({
				reason: `Price: ${EMPTY}`,
				answer: { done: 0 },
				left: [`Price: ${EMPTY}`]
			});
		})
	));

test('an import refuses a free event that keeps its price, also when the price is the stored one', () =>
	plan((planning) =>
		Effect.gen(function* () {
			const { ada } = planning;
			const made = yield* ada.CreateEvent({ ...sold, seats: null });
			yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
			const row = { name: 'Fair', tickets: 'free', price: 12 };
			expect(yield* importRow(planning, ada, row)).toMatchObject({
				id: 'fair',
				reason: `Price: ${EMPTY}`,
				answer: { done: 0 },
				left: [`Price: ${EMPTY}`]
			});
			expect((yield* eventOf(ada, made))?.price).toBe(12);
		})
	));

test('an import refuses an unchanged account that two steps lead to', () =>
	plan((planning) =>
		Effect.gen(function* () {
			const { ada } = planning;
			const made = yield* ada.CreateEvent({ ...sold, pay: 'card', account: 'DE12' });
			yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
			const row = { name: 'Fair', tickets: 'free', account: 'DE12' };
			expect(yield* importRow(planning, ada, row)).toMatchObject({
				id: 'fair',
				reason: 'Account: Leave this empty. It is only used while Pay is By card.',
				answer: { done: 0 }
			});
		})
	));

test('a national tour loses its guide in each language and its stops', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const guide = { en: 'By bus', de: 'Mit dem Bus' };
			const stops = [{ id: 'bonn', name: 'Bonn', price: 4 }];
			const regional = { scope: 'regional', region: 'north' } as const;
			yield* ada.CreateTour({ ...walk, ...regional, guide, stops });
			const { commits: atLeast } = yield* ada.UpdateTour({
				id: 'walk',
				revision: 1,
				changes: { scope: 'national' }
			});
			const found = yield* ada.TourDetails({ id: 'walk' }, { atLeast });
			expect(found?.record).toMatchObject({ region: null, guide: { en: '', de: '' }, stops: [] });
		})
	));

test('a stop that somebody changed meanwhile is not emptied without a question', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo');
			const stops = [{ id: 'bonn', name: 'Bonn', price: 4 }];
			yield* ada.CreateTour({ ...walk, scope: 'regional', region: 'north', stops });
			const change = { ...NOTHING, changed: { bonn: { price: 5 } } };
			yield* ada.UpdateTour({ id: 'walk', revision: 1, changes: { stops: change } });
			const national = { id: 'walk', revision: 1, changes: { scope: 'national' } } as const;
			expect(yield* refusal(bo.UpdateTour(national))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				changes: [{ field: 'stops.bonn.price', by: 'Ada', revision: 2 }]
			});
		})
	));

test('a row with a value out of use is left with its reason', () =>
	plan(({ ada, bring }) =>
		Effect.gen(function* () {
			const row = { createdAt: Date.UTC(2015, 2, 1), name: 'Fair' };
			const rows = [
				{ ...row, id: 'sold', tickets: 'sold', price: 12 },
				{ ...row, id: 'free', tickets: 'free' },
				{ ...row, id: 'leftover', tickets: 'free', price: 12 },
				{ ...row, id: 'unpriced', tickets: 'sold' }
			] as const;
			const left = [
				{ of: 'Event', id: 'leftover', problems: [{ fields: ['price'], text: EMPTY }] },
				{ of: 'Event', id: 'unpriced', problems: [{ fields: ['price'], text: 'Enter a price.' }] }
			];
			expect(yield* bring(rows)).toMatchObject({ brought: 2, left, differs: [] });
			expect(yield* bring(rows)).toMatchObject({ brought: 0, left, differs: [] });
			const free = yield* ada.EventDetails({ id: 'free' }).pipe(
				Effect.repeat({
					until: (found) => found !== null,
					schedule: Schedule.spaced('20 millis')
				})
			);
			expect(free?.record).toMatchObject({ ...nothing, tickets: 'free' });
		})
	));

test('seats that somebody filled in meanwhile are not emptied without a question', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo');
			yield* ada.CreateEvent({ ...sold, seats: null });
			const filled = yield* ada.UpdateEvent({
				id: 'fair',
				revision: 1,
				changes: { seats: 80 }
			});
			const free = (revision: number) =>
				bo.UpdateEvent({ id: 'fair', revision, changes: { tickets: 'free' } });
			expect(yield* refusal(free(1))).toMatchObject({
				_tag: 'ChangedMeanwhile',
				record: { seats: 80 },
				changes: [{ field: 'seats', by: 'Ada', revision: 2 }]
			});
			expect((yield* eventOf(ada, filled))?.seats).toBe(80);
			const freed = yield* free(2);
			expect((yield* eventOf(ada, freed))?.seats).toBeNull();
		})
	));

test('a price and a change to free by two people meet, in both orders', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const bo = yield* as('bo');
			const reprice = { price: 15 };
			const free = { tickets: 'free' } as const;
			for (const [id, first, second] of [
				['a', reprice, free],
				['b', free, reprice]
			] as const) {
				yield* ada.CreateEvent({ ...sold, id, name: id });
				yield* ada.UpdateEvent({ id, revision: 1, changes: first });
				expect(yield* refusal(bo.UpdateEvent({ id, revision: 1, changes: second }))).toMatchObject({
					_tag: 'ChangedMeanwhile',
					changes: [{ field: 'price', by: 'Ada', revision: 2 }]
				});
			}
		})
	));

test('a link holds its fields to the same rule', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateEvent(sold);
			yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: false });
			const ends = { event: ['fair'], maker: ['acme'] };
			const text = 'Leave this empty. It is only used while Paid is Yes.';
			expect(yield* refusal(ada.AddStand({ ...ends, paid: false, fee: 9 }))).toEqual(
				unfit([['fee'], text])
			);
			expect(yield* refusal(ada.AddStand({ ...ends, paid: true }))).toEqual(
				unfit([['fee'], 'Enter a fee.'])
			);
			yield* ada.AddStand({ ...ends, paid: true, fee: 9 });
			const id = 'fair:acme';
			expect(
				yield* refusal(ada.UpdateStand({ id, revision: 1, changes: { paid: false, fee: 9 } }))
			).toEqual(unfit([['fee'], text]));
			const { commits: atLeast } = yield* ada.UpdateStand({
				id,
				revision: 1,
				changes: { paid: false }
			});
			expect((yield* ada.StandDetails({ id }, { atLeast }))?.record).toMatchObject({
				paid: false,
				fee: null
			});
		})
	));

test('an agent reads while which value a field is used', () => {
	const { tools } = toToolkit(PlanningApi, {
		expose: ['CreateEvent', 'UpdateEvent', 'AddStand', 'UpdateStand']
	}).toolkit;
	const said = Object.values(tools).map(({ description }) => description ?? '');
	const priced = 'price is only used while tickets is sold, and is needed then.';
	expect(said.filter((each) => each.includes(priced))).toHaveLength(2);
	expect(
		said.filter((each) => each.includes('makerId is only used while tickets is sold or invited.'))
	).toHaveLength(2);
	expect(
		said.filter((each) => each.includes('fee is only used while paid is true, and is needed then.'))
	).toHaveLength(2);
});
