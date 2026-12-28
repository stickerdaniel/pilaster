import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { connect, FieldClosed, RecordMissing, RecordStore, snapshotOf } from '../index.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German', fr: 'French' });
const Sign = Schema.Struct({
	id: Schema.String,
	title: Languages.text(Schema.String),
	body: Languages.text(Schema.String.annotate({ admin: { kind: 'markdown' } }))
});
class SignRenamed extends Domain.Event('SignRenamed', snapshotOf(Sign)) {}
class RenameSign extends Domain.Command('RenameSign', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, ...Admin.changesOf({ title: Sign.fields.title }) },
	events: [SignRenamed],
	rejects: [RecordMissing, FieldClosed]
}) {}
class SignRecord extends Records.Aggregate('Sign', {
	schema: Sign,
	right: MayBorrow,
	access: { title: { readOnly: ({ person }) => person.role === 'guest' } },
	commands: [RenameSign],
	decide: { RenameSign: (_, { title }) => ({ title }) }
}) {}
class Signs extends Records.Resource('Signs', {
	from: SignRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'title',
	search: ['title', 'body'],
	filters: ['title'],
	sorts: ['title']
}) {}

const resources = Records.all(Signs);
class Square extends Domain.Model('Square', resources) {}
class SquareApi extends Domain.Api('SquareApi', { model: Square }) {}
const square = connect(SquareApi);

export const openSigns = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Square.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		Effect.gen(function* () {
			const client = yield* Effect.provide(SquareApi.clientInProcess, carry(person));
			const sources = yield* Layer.build(
				square.layer.pipe(
					Layer.provide(SquareApi.layerClientInProcess),
					Layer.provide(carry(person))
				)
			);
			const signs = yield* Effect.provide(square.source(Signs), sources);
			return { client, signs };
		}).pipe(Effect.provideContext(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	return { ada, bo, gil, pia };
});
