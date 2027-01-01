import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	FieldClosed,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	seesAll: Schema.Boolean,
	opensTags: Schema.Boolean
});
type Someone = typeof Someone.Type;

const PEOPLE: Readonly<Record<string, Someone>> = {
	ada: { id: 'ada', name: 'Ada', seesAll: true, opensTags: true },
	gil: { id: 'gil', name: 'Gil', seesAll: false, opensTags: true },
	lin: { id: 'lin', name: 'Lin', seesAll: false, opensTags: false },
	rob: { id: 'rob', name: 'Rob', seesAll: false, opensTags: true },
	hal: { id: 'hal', name: 'Hal', seesAll: false, opensTags: true }
};

class Asker extends Domain.RequestContext<Asker>()('Gallery/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Gallery/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
class MayOpenTags extends RpcMiddleware.Service<MayOpenTags, { requires: Asker }>()(
	'Gallery/MayOpenTags',
	{ error: NotAllowed }
) {}

export const Records = recordsOf({
	session: SignedIn,
	person: Asker,
	holds: (person: Someone) => (right) => right !== MayOpenTags || person.opensTags
});

const Tag = Schema.Struct({ id: Schema.String, name: Schema.String, secret: Schema.Boolean });
class TagRecord extends Records.Aggregate('Tag', {
	schema: Tag,
	right: SignedIn,
	sees: ({ seesAll }) => (seesAll ? {} : { secret: false })
}) {}

const Tags = Schema.Array(Schema.String.pipe(Admin.refersTo(() => TagRecord.schema)));
export const Picture = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	tagIds: Tags.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
	moodIds: Schema.NullOr(Tags.check(Schema.isMaxLength(3)))
});

const { tagIds } = Admin.changesOf({ tagIds: Picture.fields.tagIds });
class PictureHung extends Domain.Event('PictureHung', snapshotOf(Picture)) {}
class HangPicture extends Domain.Command('HangPicture', {
	middleware: [SignedIn],
	input: { id: Schema.String, tagIds, alsoIds: Schema.optionalKey(Tags) },
	events: [PictureHung],
	rejects: [RecordMissing, RecordArchived, ReferenceRefused, RecordUnfit, FieldClosed]
}) {}

class PictureRecord extends Records.Aggregate('Picture', {
	schema: Picture,
	right: SignedIn,
	access: {
		tagIds: {
			readOnly: ({ person }) => person.id === 'rob',
			hidden: ({ person }) => person.id === 'hal'
		}
	},
	commands: [HangPicture],
	decide: {
		HangPicture: (_, { tagIds = { added: [], removed: [] }, alsoIds = [] }) => ({
			tagIds: { ...tagIds, added: [...tagIds.added, ...alsoIds] }
		})
	}
}) {}

export const Hang = Admin.Action('HangPicture', {
	command: HangPicture,
	right: SignedIn,
	on: PictureRecord.schema,
	many: true,
	title: 'Hang',
	given: { id: 'id' }
});

export class Pictures extends Records.Resource('Pictures', {
	from: PictureRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'tagIds'],
	filters: ['tagIds', 'moodIds'],
	sorts: ['name'],
	actions: [Hang],
	note: (picture) => {
		if (picture.name === 'Study') return 'a study';
		const { length = 0 } = (picture.name === 'Portrait' ? picture.moodIds : picture.tagIds) ?? [];
		return `${length} words`;
	}
}) {}

const Wall = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	pictureId: Schema.String.pipe(Admin.refersTo(() => PictureRecord.schema))
});
class WallRecord extends Records.Aggregate('Wall', {
	schema: Wall,
	right: SignedIn
}) {}
class Walls extends Records.Resource('Walls', {
	from: WallRecord,
	right: SignedIn,
	title: 'name'
}) {}

class TagList extends Records.Resource('Tags', {
	from: TagRecord,
	right: { list: SignedIn, record: MayOpenTags },
	title: 'name',
	search: ['name'],
	sorts: ['name'],
	lists: [{ of: () => Pictures, through: 'tagIds' }]
}) {}

const resources = Records.all(Pictures, TagList, Walls);
class Gallery extends Domain.Model('Gallery', resources) {}
class GalleryApi extends Domain.Api('GalleryApi', { model: Gallery }) {}

const named = (name: string) => ({ id: name.toLowerCase(), name });
export const TAGS = [
	{ ...named('Red'), secret: false },
	{ ...named('Blue'), secret: false },
	{ ...named('Old'), secret: false },
	{ ...named('Stolen'), secret: true },
	{ ...named('Forged'), secret: true }
];

export const guards = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) =>
		Effect.provideService(
			effect,
			Asker,
			PEOPLE[headers['person'] ?? ''] ?? (PEOPLE['lin'] as Someone)
		)
	),
	Layer.succeed(
		MayOpenTags,
		Effect.fn(function* (effect) {
			return yield* (yield* Asker).opensTags ? effect : new NotAllowed();
		})
	),
	Layer.succeed(Records.People, { now: (id) => Effect.succeed(PEOPLE[id] ?? null) })
);

export const carry = (person: string) =>
	RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
		next({ ...request, headers: Headers.set(request.headers, 'person', person) })
	);

export const openGallery = Effect.fn(function* (
	store: Layer.Layer<RecordStore, unknown> = RecordStore.layerMemory
) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Gallery.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(store),
			Layer.provideMerge(guards)
		)
	);
	const as = (person: string) =>
		Effect.provideContext(Effect.provide(GalleryApi.clientInProcess, carry(person)), context);
	const [ada, gil, lin, rob, hal] = yield* Effect.all([
		as('ada'),
		as('gil'),
		as('lin'),
		as('rob'),
		as('hal')
	]);
	const all = { search: '', filters: {} };
	const shown = Effect.fn(function* (
		client: typeof ada,
		id: string,
		atLeast: ReadonlyArray<{ readonly stream: string; readonly version: number }> = []
	) {
		yield* client.PictureCount(all, { atLeast });
		const found = yield* client.PictureDetails({ id }, { atLeast });
		if (!found) return yield* Effect.die(`There is no picture ${id}`);
		return found;
	});
	const stockTags = Effect.fn(function* (
		tags: ReadonlyArray<{ id: string; name: string; secret: boolean }>
	) {
		yield* Effect.forEach(tags, (tag) => ada.CreateTag(tag), { concurrency: 20 });
		yield* ada.TagCount(all).pipe(
			Effect.repeat({
				until: (count) => count >= tags.length,
				schedule: Schedule.spaced('5 millis')
			})
		);
	});
	return { ada, gil, lin, rob, hal, shown, stockTags, all, context };
});
