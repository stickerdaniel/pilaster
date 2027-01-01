import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { connect, RecordStore } from '../index.ts';
import type { Table } from '../store.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German' });
const { fields: Named } = Schema.Struct({ id: Schema.String, name: Schema.String });

const Maker = Schema.Struct({ ...Named, phone: Schema.String, secret: Schema.Boolean });
class MakerRecord extends Records.Aggregate('Maker', {
	schema: Maker,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: { phone: { hidden: ({ person }) => person.role !== 'staff' } }
}) {}
class OpenMakers extends Records.Lens('OpenMakers', {
	from: MakerRecord,
	where: () => ({ secret: false })
}) {}
class Makers extends Records.Resource('Makers', {
	from: MakerRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name', 'phone'],
	lenses: [OpenMakers]
}) {}

const Deal = Schema.Struct({
	id: Schema.String,
	makerId: Schema.String.pipe(Admin.refersTo(() => MakerRecord.schema)),
	note: Schema.String
});
class DealRecord extends Records.Aggregate('Deal', {
	schema: Deal,
	right: MayBorrow
}) {}
class Deals extends Records.Resource('Deals', {
	from: DealRecord,
	right: MayBorrow,
	title: 'makerId',
	search: ['makerId', 'note']
}) {}

const Letter = Schema.Struct({
	id: Schema.String,
	subject: Schema.String,
	place: Schema.String,
	sealed: Schema.Boolean
});
class LetterRecord extends Records.Aggregate('Letter', {
	schema: Letter,
	right: MayBorrow,
	access: {
		subject: {
			hidden: ({ person, values }) => person.role !== 'staff' && values.sealed !== false
		}
	}
}) {}
class Letters extends Records.Resource('Letters', {
	from: LetterRecord,
	right: MayBorrow,
	title: 'subject',
	search: ['subject', 'place']
}) {}

const Reply = Schema.Struct({
	id: Schema.String,
	letterId: Schema.String.pipe(Admin.refersTo(() => LetterRecord.schema))
});
class ReplyRecord extends Records.Aggregate('Reply', {
	schema: Reply,
	right: MayBorrow
}) {}
class Replies extends Records.Resource('Replies', {
	from: ReplyRecord,
	right: MayBorrow,
	title: 'letterId',
	search: ['letterId']
}) {}

const Poster = Schema.Struct({ id: Schema.String, title: Languages.text(Schema.String) });
class PosterRecord extends Records.Aggregate('Poster', {
	schema: Poster,
	right: MayBorrow
}) {}
class Posters extends Records.Resource('Posters', {
	from: PosterRecord,
	right: MayBorrow,
	title: 'title',
	search: ['title']
}) {}

const Stall = Schema.Struct({
	...Named,
	makerIds: Schema.Array(Schema.String)
		.annotate({ admin: { as: 'badge' } })
		.pipe(Admin.refersTo(() => MakerRecord.schema))
});
class StallRecord extends Records.Aggregate('Stall', {
	schema: Stall,
	right: MayBorrow
}) {}
class Stalls extends Records.Resource('Stalls', {
	from: StallRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name']
}) {}

const plain = { schema: Schema.Struct(Named), right: MayBorrow } as const;
class VaultRecord extends Records.Aggregate('Vault', plain) {}
class Vaults extends Records.Resource('Vaults', {
	from: VaultRecord,
	right: { list: MaySeeShelves, record: MayBorrow },
	title: 'name',
	search: ['name']
}) {}
class DrawerRecord extends Records.Aggregate('Drawer', plain) {}
class Drawers extends Records.Resource('Drawers', {
	from: DrawerRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'name',
	search: ['name']
}) {}
class DraftRecord extends Records.Aggregate('Draft', plain) {}
class Drafts extends Records.Resource('Drafts', {
	from: DraftRecord,
	right: SignedIn,
	title: 'name',
	search: ['name'],
	inSearch: false
}) {}

const resources = Records.all(
	Makers,
	Deals,
	Letters,
	Replies,
	Posters,
	Stalls,
	Vaults,
	Drawers,
	Drafts
);
class Fair extends Domain.Model('Fair', resources) {}
class FairApi extends Domain.Api('FairApi', { model: Fair }) {}
connect(FairApi);

type Finding = (name: string, find: Effect.Effect<unknown>) => Effect.Effect<unknown>;

const watched = (
	store: Layer.Layer<RecordStore>,
	finding: { current: Finding },
	loaded: string[]
) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (kept) => ({
			...kept,
			table: ((shape) =>
				Effect.map(kept.table(shape), (table) => ({
					...table,
					all: (...asked: Parameters<(typeof table)['all']>) =>
						Effect.tap(table.all(...asked), (rows) =>
							Effect.sync(() => void loaded.push(...rows.map(() => shape.name)))
						),
					find: (...asked: Parameters<Table<{ readonly id: string }>['find']>) =>
						Effect.suspend(() =>
							finding.current(shape.name, (table.find as (...asked: unknown[]) => never)(...asked))
						)
				}))) as (typeof kept)['table']
		}))
	).pipe(Layer.provide(store));

export const openFair = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const finding: { current: Finding } = { current: (_, find) => find };
	const loaded: string[] = [];
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Fair.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(watched(store, finding, loaded), guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Error'));
	const as = (person: PersonId) =>
		Effect.provide(FairApi.clientInProcess, carry(person)).pipe(Effect.provideContext(context));
	const [ada, gil, kim, pia] = yield* Effect.all([as('ada'), as('gil'), as('kim'), as('pia')]);
	return { ada, gil, kim, pia, finding, loaded };
});
