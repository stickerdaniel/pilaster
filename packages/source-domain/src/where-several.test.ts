import * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import type { WhereOf } from './filter.ts';
import { connect, RecordStore } from './index.ts';
import { carry, guardsLive, MayBorrow, Records, type PersonId } from './testing/workshop.ts';

const State = Schema.Literals(['booked', 'here', 'left', 'canceled']);
const Box = Schema.Struct({ id: Schema.String });
class BoxRecord extends Records.Aggregate('Box', { schema: Box, right: MayBorrow }) {}
class Boxes extends Records.Resource('Boxes', { from: BoxRecord, right: MayBorrow, title: 'id' }) {}

const Stay = Schema.Struct({
	id: Schema.String,
	state: State,
	boxId: Schema.String.pipe(Admin.refersTo(() => BoxRecord.schema))
});
class StayRecord extends Records.Aggregate('Stay', {
	schema: Stay,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { state: { in: ['booked', 'left'] } }),
	offers: {
		boxId: {
			has: {
				taken: { through: 'boxId', where: () => ({ state: { in: ['booked', 'here'] } }) }
			},
			where: () => ({ taken: false })
		}
	}
}) {}
class Over extends Records.Lens('Over', {
	from: StayRecord,
	title: 'Over',
	where: () => ({ state: { notIn: ['booked', 'here'] } }),
	list: ['id'],
	sort: { by: 'createdAt' }
}) {}
class Stays extends Records.Resource('Stays', {
	from: StayRecord,
	right: MayBorrow,
	title: 'id',
	sorts: ['createdAt'],
	lenses: [Over]
}) {}

const resources = Records.all(Boxes, Stays);
class Kennel extends Domain.Model('Kennel', resources) {}
class KennelApi extends Domain.Api('KennelApi', { model: Kennel }) {}
connect(KennelApi);

const everything = { search: '', filters: {} };
const open = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Kennel.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
		)
	);
	const as = (person: PersonId) =>
		Effect.provide(KennelApi.clientInProcess, carry(person)).pipe(Effect.provideContext(context));
	const ada = yield* as('ada');
	const boxes = yield* Effect.forEach(State.literals, (id) => ada.CreateBox({ id }));
	yield* ada.BoxCount(everything, { atLeast: boxes.flatMap(({ commits }) => commits) });
	const stays = yield* Effect.forEach(State.literals, (state) =>
		ada.CreateStay({ id: state, state, boxId: state })
	);
	const atLeast = stays.flatMap(({ commits }) => commits);
	yield* ada.StayCount(everything, { atLeast });
	return { as, ada, atLeast };
});

test('a condition names several values of a choice: in an offer, in a rule and in a lens', () =>
	open.pipe(
		Effect.flatMap(
			Effect.fn(function* ({ as, ada, atLeast }) {
				const asked = { field: 'boxId', search: '', follows: {} };
				const { entries } = yield* ada.StayChoices(asked, { atLeast });
				expect(entries.map(({ id }) => id).toSorted()).toEqual(['canceled', 'left']);
				expect(yield* (yield* as('gil')).StayCount(everything, { atLeast })).toBe(2);
				expect(yield* ada.StayCount({ ...everything, lens: 'Over' }, { atLeast })).toBe(2);
			})
		),
		Effect.scoped,
		Effect.runPromise
	));

interface Held {
	readonly state: typeof State.Type | null;
	readonly floor: 1 | 2 | 3;
	readonly tags: ReadonlyArray<'quiet' | 'sunny' | 'warm'>;
}
const held: Held = { state: 'here', floor: 2, tags: ['quiet'] };
const where = (each: WhereOf<Held>) => matches(each as Domain.Filter<Held>, held);

test('a condition takes the values of its field alone', () => {
	expect(where({ state: { in: ['booked', 'here'] }, floor: { in: [2, 3] } })).toBe(true);
	expect(where({ state: { notIn: ['booked', 'here'] } })).toBe(false);
	expect(where({ OR: [{ floor: { in: [1, 3] } }, { NOT: { state: { in: ['left'] } } }] })).toBe(
		true
	);
	expect(where({ tags: { some: { in: ['quiet', 'warm'] } } })).toBe(true);
	expect(where({ state: null })).toBe(false);
	// @ts-expect-error A stay is never lost
	expect(where({ state: { in: ['here', 'lost'] } })).toBe(true);
	// @ts-expect-error There are three floors
	expect(where({ floor: { in: [2, 4] } })).toBe(true);
	// @ts-expect-error No box is loud
	expect(where({ tags: { some: { in: ['quiet', 'loud'] } } })).toBe(true);
});
