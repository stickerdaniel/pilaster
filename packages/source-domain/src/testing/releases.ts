import * as Domain from '@alchemy.run/domain';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Admin from '#repo/core/internal';
import { RecordMissing, RecordUnfit, snapshotOf } from '../index.ts';
import { Hosted } from './hosted.ts';
import { oneProcessWith } from './one-process.ts';
import { tablesIn, type startPostgres } from './postgres.ts';
import { carry, guardsLive, MaySeeShelves, Records, SignedIn, type PersonId } from './workshop.ts';

export interface Release {
	readonly checks?: 'fields' | 'record';
	readonly lacks?: 'small';
	readonly adds?: 'level';
	readonly version?: number;
}

const Strict = {
	text: Schema.String.check(Schema.isNonEmpty()) as unknown as typeof Schema.String,
	number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)) as unknown as typeof Schema.Int,
	tag: Schema.String.check(Schema.isMaxLength(3)) as unknown as typeof Schema.String
};
const Loose: typeof Strict = { text: Schema.String, number: Schema.Int, tag: Schema.String };

const LooseLine = Schema.Struct({ id: Schema.String, code: Schema.String });
const StrictLine = Schema.Struct({ id: Schema.String, code: Strict.text }).check(
	Schema.makeFilter(({ code }) => (code[0] as string).toUpperCase() !== 'X' || 'X is not for sale.')
) as unknown as typeof LooseLine;
const LooseLines = Admin.Parts(LooseLine, { title: 'code' });
const StrictLines = Admin.Parts(StrictLine, { title: 'code' }).check(
	Schema.makeFilter(
		(lines) =>
			new Set(lines.map(({ code }) => code)).size === lines.length || 'Name each code only once.'
	),
	Schema.makeFilter(
		(lines) =>
			!lines.some(({ code }) => (code[0] as string).toUpperCase() === 'Y') || 'Y is sold out.'
	)
) as unknown as typeof LooseLines;
const StrictWish = Strict.text.check(
	Schema.isMaxLength(9),
	Schema.makeFilter((wish) => (wish[0] as string).trim() !== '' || 'Start with a word.')
) as unknown as typeof Schema.String;
const LoosePlace = Schema.NullOr(Admin.Address());
const StrictPlace = LoosePlace.check(
	Schema.makeFilter(
		(place) => place?.country !== 'DE' || place.postalCode !== '' || 'Germany needs a postal code.'
	)
) as unknown as typeof LoosePlace;

const Both = Admin.Choice({ big: 'Big', small: 'Small' });
const Big = Admin.Choice({ big: 'Big' }) as unknown as typeof Both;

const shopAt = ({ checks, lacks, adds, version = 0 }: Release) => {
	const { text, number, tag } = checks === 'fields' ? Strict : Loose;
	const Fields = Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		note: text,
		pieces: number,
		tags: Schema.Array(tag).annotate({ admin: { kind: 'tags' } }),
		kind: lacks ? Big : Both,
		place: checks === 'fields' ? StrictPlace : LoosePlace,
		lines: checks === 'fields' ? StrictLines : LooseLines,
		...((adds ? { level: Schema.Int } : {}) as object)
	});
	const Whole = Fields.check(
		Schema.makeFilter(
			({ note }) => note !== '' || { path: ['note'], issue: 'Each item needs a note.' }
		)
	) as unknown as typeof Fields;
	const Item = checks === 'record' ? Whole : Fields;

	class ItemCalled extends Domain.Event('ItemCalled', snapshotOf(Item)) {}
	const own = {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String, name: Schema.String },
		events: [ItemCalled]
	} as const;
	class CallItem extends Domain.Command('CallItem', {
		...own,
		rejects: [RecordMissing, RecordUnfit]
	}) {}
	class EmptyItem extends Domain.Command('EmptyItem', {
		...own,
		rejects: [RecordMissing, RecordUnfit]
	}) {}
	class WipeItem extends Domain.Command('WipeItem', {
		...own,
		rejects: (checks === 'record' ? [RecordMissing, RecordUnfit] : [RecordMissing]) as [
			typeof RecordMissing
		]
	}) {}
	class PlaceItem extends Domain.Command('PlaceItem', {
		...own,
		input: { id: Schema.String, place: LoosePlace },
		rejects: [RecordMissing, RecordUnfit]
	}) {}
	class AddLine extends Domain.Command('AddLine', {
		...own,
		input: { id: Schema.String, code: Schema.String },
		rejects: [RecordMissing, RecordUnfit]
	}) {}
	class ItemRecord extends Records.Aggregate('Item', {
		schema: Item,
		right: MaySeeShelves,
		sees: ({ role }) => (role === 'staff' ? {} : { kind: 'big' }),
		deletes: MaySeeShelves,
		commands: [CallItem, EmptyItem, WipeItem, PlaceItem, AddLine],
		decide: {
			CallItem: (_, { name }) => ({ name }),
			EmptyItem: () => ({ note: '' }),
			WipeItem: () => ({ note: '' }),
			PlaceItem: (_, { place }) => ({ place }),
			AddLine: ({ lines }, { code }) => ({ lines: [...lines, { id: 'added', code }] })
		}
	}) {}
	const itemId = Schema.String.pipe(Admin.refersTo(() => ItemRecord.schema));
	const Box = Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		itemId: Schema.NullOr(itemId)
	});
	class BoxRecord extends Records.Aggregate('Box', {
		schema: Box,
		right: MaySeeShelves
	}) {}
	const Copy = Schema.Struct({ id: Schema.String, itemId, note: text });
	class CopyRecord extends Records.Aggregate('Copy', {
		schema: Copy,
		right: MaySeeShelves,
		derives: { note: 'itemId.note' }
	}) {}
	const Supplied = Schema.Struct({
		itemId,
		boxId: Schema.String.pipe(Admin.refersTo(() => BoxRecord.schema)),
		wish: checks === 'fields' ? StrictWish : Schema.String
	});
	const Supply =
		checks === 'record'
			? (Supplied.check(
					Schema.makeFilter(
						({ wish }) => wish !== '' || { path: ['wish'], issue: 'Each supply needs a wish.' }
					)
				) as unknown as typeof Supplied)
			: Supplied;
	class SupplyRecord extends Records.Link('Supply', {
		schema: Supply,
		between: ['itemId', 'boxId'],
		right: MaySeeShelves
	}) {}
	const shown = { right: MaySeeShelves, version };
	class Items extends Records.Resource('Items', {
		...shown,
		from: ItemRecord,
		title: 'name',
		sorts: ['name', 'note', 'pieces'],
		filters: ['note', 'pieces', 'tags'],
		imports: MaySeeShelves,
		exports: MaySeeShelves,
		onMany: ['Archive', 'Restore'],
		actions: [
			Admin.Action('CallItem', {
				command: CallItem,
				right: MaySeeShelves,
				title: 'Call',
				on: ItemRecord.schema,
				given: { id: 'id' },
				many: true
			})
		]
	}) {}
	class Boxes extends Records.Resource('Boxes', { ...shown, from: BoxRecord, title: 'name' }) {}
	class Copies extends Records.Resource('Copies', { ...shown, from: CopyRecord, title: 'note' }) {}
	class Supplies extends Records.Resource('Supplies', { ...shown, from: SupplyRecord }) {}
	const resources = Records.all(Items, Boxes, Copies, Supplies);
	class Shop extends Domain.Model('Shop', resources) {}
	class ShopApi extends Domain.Api('ShopApi', { model: Shop }) {}
	return {
		ShopApi,
		ItemRecord,
		SupplyRecord,
		live: resources.guards.pipe(
			Layer.provideMerge(Shop.layer(resources.layer)),
			Layer.provideMerge(guardsLive)
		)
	};
};

export const openReleases = Effect.fnUntraced(function* ({
	emptyDatabase
}: Effect.Success<typeof startPostgres>) {
	const { client } = yield* emptyDatabase;
	const database: typeof client = Layer.succeedContext(yield* Layer.build(client));
	return Effect.fnUntraced(function* (release: Release = {}) {
		const server = yield* Scope.make();
		const stop = Scope.close(server, Exit.void);
		yield* Effect.addFinalizer(() => stop);
		const { ShopApi, ItemRecord, SupplyRecord, live } = shopAt(release);
		const told: string[] = [];
		const logger = Logger.make(
			({ message, cause }) => void told.push(`${String(message)} ${Cause.pretty(cause)}`)
		);
		const built = yield* Layer.build(
			live.pipe(
				Layer.provide(oneProcessWith({}).pipe(Layer.provide(database), Layer.orDie)),
				Layer.provideMerge(tablesIn(database)),
				Layer.provideMerge(Logger.layer([logger]))
			)
		).pipe(Effect.provideService(Hosted, ShopApi.model), Scope.provide(server));
		const clientOf = (person: PersonId) =>
			ShopApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(built));
		const ada = yield* clientOf('ada');
		const made = Effect.fnUntraced(function* (item: Parameters<typeof ada.CreateItem>[0]) {
			const { commits } = yield* ada.CreateItem(item);
			yield* ada.ItemCount({ search: '', filters: {} }, { atLeast: commits });
			yield* ada.ItemDetails({ id: item.id }, { atLeast: commits });
		});
		const ended = (id: string, by = ada) =>
			by.PilasterRunAnswer({ id }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('50 millis')
				}),
				Effect.timeout('20 seconds')
			);
		return {
			ada,
			clientOf,
			made,
			ItemRecord,
			SupplyRecord,
			here: Effect.provide(built),
			ended,
			told,
			stop
		};
	});
});
