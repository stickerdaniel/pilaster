import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { connect, RecordStore } from './index.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	type PersonId
} from './testing/workshop.ts';

const rules = { since: '' };
const Guest = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	born: Schema.NullOr(
		Schema.String.check(Schema.makeFilter((born: string) => born >= rules.since))
	).annotate({ admin: { kind: 'date' } }),
	shy: Schema.Boolean
});
class GuestRecord extends Records.Aggregate('Guest', {
	schema: Guest,
	right: MayBorrow,
	access: {
		born: { hidden: ({ person, values }) => person.role !== 'staff' && values.shy !== false }
	}
}) {}
class Guests extends Records.Resource('Guests', {
	from: GuestRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'name',
	subtitle: 'born',
	search: ['name'],
	list: ['shy', 'name']
}) {}

const Visit = Schema.Struct({
	id: Schema.String,
	guestId: Schema.String.pipe(Admin.refersTo(() => GuestRecord.schema))
});
class VisitRecord extends Records.Aggregate('Visit', { schema: Visit, right: MayBorrow }) {}
class Visits extends Records.Resource('Visits', {
	from: VisitRecord,
	right: MayBorrow,
	title: 'id',
	subtitle: 'guestId'
}) {}

const Bill = Schema.Struct({
	id: Schema.String,
	visitId: Schema.String.pipe(Admin.refersTo(() => VisitRecord.schema))
});
class BillRecord extends Records.Aggregate('Bill', { schema: Bill, right: MayBorrow }) {}
class Bills extends Records.Resource('Bills', {
	from: BillRecord,
	right: MayBorrow,
	title: 'id'
}) {}

const resources = Records.all(Guests, Visits, Bills);
class Inn extends Domain.Model('Inn', resources) {}
class InnApi extends Domain.Api('InnApi', { model: Inn }) {}
connect(InnApi);

const open = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Inn.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
		)
	);
	const as = (person: PersonId) =>
		Effect.provide(InnApi.clientInProcess, carry(person)).pipe(Effect.provideContext(context));
	const ada = yield* as('ada');
	const guests = yield* Effect.forEach(
		[
			{ id: 'g1', name: 'Kim Lee', born: '1990-05-01', shy: false },
			{ id: 'g2', name: 'Kim Lee', born: '2001-11-30', shy: true },
			{ id: 'g3', name: 'Kim Lee', born: null, shy: false }
		],
		(guest) => ada.CreateGuest(guest)
	);
	const atLeast = guests.flatMap(({ commits }) => commits);
	yield* ada.GuestCount({ search: '', filters: {} }, { atLeast });
	yield* ada.VisitChoices({ field: 'guestId', search: '' }, { atLeast });
	return as;
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const offeredTo = (person: PersonId) =>
	run(
		Effect.gen(function* () {
			const client = yield* (yield* open)(person);
			return (yield* client.VisitChoices({ field: 'guestId', search: '' })).entries;
		})
	);

test('a choice has the second line of its record, and none where the record has no value', async () => {
	expect(await offeredTo('ada')).toEqual([
		{ id: 'g1', label: 'Kim Lee', detail: '1990-05-01' },
		{ id: 'g2', label: 'Kim Lee', detail: '2001-11-30' },
		{ id: 'g3', label: 'Kim Lee' }
	]);
});

test('a second line that is hidden on one record looks like an empty one', async () => {
	expect(await offeredTo('gil')).toEqual([
		{ id: 'g1', label: 'Kim Lee', detail: '1990-05-01' },
		{ id: 'g2', label: 'Kim Lee' },
		{ id: 'g3', label: 'Kim Lee' }
	]);
});

test('a person who may not open the records gets neither names nor second lines', async () => {
	expect(await offeredTo('pia')).toEqual([]);
});

test('a choice of a record with a reference as its second line has the title alone', () =>
	run(
		Effect.gen(function* () {
			const client = yield* (yield* open)('ada');
			const { commits } = yield* client.CreateVisit({ id: 'v1', guestId: 'g1' });
			const { entries } = yield* client.BillChoices(
				{ field: 'visitId', search: '' },
				{ atLeast: commits }
			);
			expect(entries).toEqual([{ id: 'v1', label: 'v1' }]);
		})
	));

test('a hit of the search tells the second line first, and leaves out a hidden one', () =>
	run(
		Effect.gen(function* () {
			const as = yield* open;
			const told = Effect.fn(function* (person: PersonId) {
				const { groups } = yield* (yield* as(person)).PilasterSearch({ term: 'kim', only: null });
				return groups.flatMap(({ hits }) => hits.map(({ record }) => record));
			});
			expect(yield* told('ada')).toEqual([{ born: '1990-05-01' }, { born: '2001-11-30' }, {}]);
			expect(yield* told('gil')).toEqual([{ born: '1990-05-01' }, {}, {}]);
			expect(yield* told('pia')).toEqual([]);
			expect(Admin.lineOf(Guests).line).toEqual(['born']);
		})
	));

test('a value from before a stricter rule stays in the choices and in the search', () =>
	run(
		Effect.gen(function* () {
			const client = yield* (yield* open)('ada');
			yield* Effect.acquireRelease(
				Effect.sync(() => void (rules.since = '2000-01-01')),
				() => Effect.sync(() => void (rules.since = ''))
			);
			const { entries } = yield* client.VisitChoices({ field: 'guestId', search: '' });
			expect(entries).toContainEqual({ id: 'g1', label: 'Kim Lee', detail: '1990-05-01' });
			const { groups, unanswered } = yield* client.PilasterSearch({ term: 'kim', only: null });
			expect(unanswered).toEqual([]);
			expect(groups.flatMap(({ hits }) => hits.map(({ id }) => id))).toEqual(['g1', 'g2', 'g3']);
		})
	));
