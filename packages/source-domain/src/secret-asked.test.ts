import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './store.ts';
import { plain, plainVault } from './testing/accounts.ts';
import { startPostgres } from './testing/postgres.ts';
import { carry, guardsLive, MayBorrow, Records, type PersonId } from './testing/workshop.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));
const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const right = MayBorrow;
const Pin = Schema.NullOr(Admin.Secret(Schema.String));
const Room = Schema.Struct({ id: Schema.String, alarm: Pin });
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right,
	access: { alarm: { hidden: ({ person }) => person.id === 'gil' } }
}) {}
const Key = Schema.Struct({
	id: Schema.String,
	pin: Pin,
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))
});
class KeyRecord extends Records.Aggregate('Key', {
	schema: Key,
	right,
	access: { pin: { hidden: ({ person }) => person.id === 'gil' } }
}) {}
const has = {
	guarded: { of: () => KeyRecord, through: 'roomId', where: () => ({ pin: { not: null } }) }
} as const;
class Alarmed extends Records.Filter('Alarmed', {
	from: RoomRecord,
	choices: { yes: { title: 'With an alarm', where: () => ({ alarm: { not: null } }) } }
}) {}
class Guarded extends Records.Filter('Guarded', {
	from: RoomRecord,
	has,
	choices: { yes: { title: 'With a PIN', where: () => ({ guarded: true }) } }
}) {}
class Safe extends Records.Lens('Safe', {
	from: RoomRecord,
	has,
	where: () => ({ guarded: true })
}) {}
class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right,
	title: 'id',
	sorts: ['id'],
	filters: [Alarmed, Guarded],
	lenses: [Safe]
}) {}
class Keys extends Records.Resource('Keys', { from: KeyRecord, right, title: 'id' }) {}
const resources = Records.all(Rooms, Keys);
class House extends Domain.Model('House', resources) {}
class HouseApi extends Domain.Api('HouseApi', { model: House }) {}

test.each(['memory', 'Postgres'] as const)(
	'a condition tells whether a secret is set, and is closed where the field is hidden: %s',
	(kind) =>
		run(
			Effect.gen(function* () {
				const context = yield* Layer.build(
					resources.guards.pipe(
						Layer.provideMerge(House.layer(resources.layer)),
						Layer.provide(Domain.InMemory),
						Layer.provide(plainVault),
						Layer.provideMerge(Layer.mergeAll(yield* STORES[kind], guardsLive))
					)
				);
				const as = (person: PersonId) =>
					HouseApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
				const [ada, gil] = yield* Effect.all([as('ada'), as('gil')]);
				const box = (of: string, id: string) => ({
					...plain(id, 'made up'),
					subject: `${of}/${id}`
				});
				const sent = [
					yield* ada.CreateRoom({ id: 'attic', alarm: box('Room', 'attic') } as never),
					yield* ada.CreateRoom({ id: 'hall', alarm: null } as never),
					yield* ada.CreateKey({ id: 'a', roomId: 'hall', pin: box('Key', 'a') } as never),
					yield* ada.CreateKey({ id: 'b', roomId: 'attic', pin: null } as never)
				];
				const page = (client: typeof ada, asked: object) =>
					Effect.map(
						Effect.exit(
							client.RoomPage(
								{
									search: '',
									filters: {},
									sort: { by: 'id', descending: false },
									take: 25,
									after: null,
									...asked
								} as never,
								{ atLeast: sent.flatMap(({ commits }) => commits) as never }
							)
						),
						(exit) =>
							Exit.isSuccess(exit)
								? exit.value.entries.map(({ record }) => record.id)
								: String(exit.cause)
					);
				const alarmed = { filters: { Alarmed: ['yes'] } };
				const guarded = { filters: { Guarded: ['yes'] } };
				expect(yield* page(ada, alarmed)).toEqual(['attic']);
				expect(yield* page(ada, guarded)).toEqual(['hall']);
				expect(yield* page(ada, { lens: 'Safe' })).toEqual(['hall']);
				expect(yield* page(gil, alarmed)).toContain('FieldUnseen');
				expect(yield* page(gil, guarded)).toContain('FieldUnseen');
				expect(yield* page(gil, { lens: 'Safe' })).toContain('LensMissing');
			})
		)
);
