import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { Actor } from './flat.ts';
import { RecordStore } from './store.ts';
import { carry, guards, Hang, Records } from './testing/gallery.ts';

const { right } = Hang;

const Guest = Schema.Struct({ id: Schema.String, name: Schema.String, secret: Schema.Boolean });
class GuestRecord extends Records.Aggregate('Guest', {
	schema: Guest,
	right,
	sees: ({ seesAll }) => (seesAll ? {} : { secret: false })
}) {}
class Guests extends Records.Resource('Guests', { from: GuestRecord, right, title: 'name' }) {}

const GuestId = Schema.String.pipe(Admin.refersTo(() => GuestRecord.schema));
const Table = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	seatedIds: Schema.NonEmptyArray(GuestId),
	hostIds: Schema.Array(GuestId).check(Schema.isMinLength(2)),
	spareIds: Schema.NullOr(Schema.Array(GuestId).check(Schema.isMinLength(1))),
	lateIds: Schema.optionalKey(Schema.Array(GuestId).check(Schema.isMinLength(1)))
});
class TableLaid extends Domain.Event('TableLaid', { table: Table, by: Actor }) {}
class LayTable extends Domain.Command('LayTable', {
	middleware: [right],
	input: Table.fields,
	events: [TableLaid]
}) {}
class TableLog extends Domain.Aggregate('Table', {
	id: Schema.String,
	state: Schema.NullOr(Table),
	initial: null,
	commands: [LayTable],
	keyOf: ({ id }) => id,
	decide: {
		LayTable: (_, table) =>
			Effect.succeed([new TableLaid({ table, by: { id: 'ada', name: 'Ada' } })])
	},
	evolve: { TableLaid: (_, { table }) => table }
}) {}
class Tables extends Records.Resource('Tables', {
	from: Records.ByHand({ schema: Table, aggregate: TableLog, record: ({ table }) => table }),
	right,
	title: 'name',
	sorts: ['name'],
	exports: right
}) {}

const resources = Records.all(Tables, Guests);
class Hall extends Domain.Model('Hall', resources) {}
class HallApi extends Domain.Api('HallApi', { model: Hall }) {}

const openHall = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Hall.layer(resources.layer)),
			Layer.provide([Domain.InMemory, RecordStore.layerMemory]),
			Layer.provideMerge(guards)
		)
	);
	const as = (person: string) =>
		HallApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	return { ada: yield* as('ada'), gil: yield* as('gil') };
});

const whole = {
	id: 'oak',
	name: 'Oak',
	seatedIds: ['mole'],
	hostIds: ['mole', 'bea'],
	spareIds: ['mole'],
	lateIds: ['mole']
} as const;
const part = { ...whole, seatedIds: [], hostIds: ['bea'], spareIds: null, lateIds: [] };

test('a person opens a record whose list needs more references than they may see', () =>
	Effect.gen(function* () {
		const { ada, gil } = yield* openHall;
		const guests = [
			yield* ada.CreateGuest({ id: 'mole', name: 'Mole', secret: true }),
			yield* ada.CreateGuest({ id: 'bea', name: 'Bea', secret: false })
		];
		const laid = yield* ada.LayTable(whole);
		const atLeast = [...guests, laid].flatMap(({ commits }) => commits);
		const sort = { by: 'name', descending: false } as const;
		const asked = { search: '', filters: {}, sort, after: null };
		const seen = Effect.fn(function* (client: typeof ada) {
			const page = yield* client.TablePage({ ...asked, take: 25 }, { atLeast });
			const found = yield* client.TableDetails({ id: 'oak' }, { atLeast });
			const { rows } = yield* client.TableExport({
				...asked,
				fields: ['id', 'name', 'seatedIds', 'hostIds', 'spareIds', 'lateIds']
			});
			return [page.entries[0]?.record, found?.record, rows[0]?.record];
		});
		expect(yield* seen(ada)).toEqual([whole, whole, whole]);
		expect(yield* seen(gil)).toEqual([part, part, part]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a record that is stored with fewer references than its list needs is refused', () =>
	Effect.gen(function* () {
		const { ada } = yield* openHall;
		const sent = ada.LayTable({ ...whole, hostIds: ['bea'] });
		expect((yield* Effect.exit(sent))._tag).toBe('Failure');
	}).pipe(Effect.scoped, Effect.runPromise));
