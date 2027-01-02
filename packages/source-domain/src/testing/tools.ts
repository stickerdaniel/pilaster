import * as Domain from '@alchemy.run/domain';
import * as InMemory from '@alchemy.run/domain/InMemory';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { WorkflowEngine } from 'effect/workflow';
import * as Admin from '#repo/core/internal';
import { FileStore, FileStoreFailed, folderOf } from '../files/index.ts';
import { checked } from '../files/store.ts';
import {
	connect,
	FileRefused,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	snapshotOf
} from '../index.ts';
import { Hosted } from './hosted.ts';

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	isStaff: Schema.Boolean,
	lacks: Schema.Array(Schema.Literals(['MayRead', 'MayEdit']))
});
type Someone = typeof Someone.Type;

const PEOPLE = {
	ada: { id: 'ada', name: 'Ada', isStaff: true, lacks: [] },
	bo: { id: 'bo', name: 'Bo', isStaff: true, lacks: [] },
	kim: { id: 'kim', name: 'Kim', isStaff: false, lacks: [] },
	max: { id: 'max', name: 'Max', isStaff: true, lacks: ['MayEdit'] },
	gil: { id: 'gil', name: 'Gil', isStaff: true, lacks: ['MayRead'] }
} as const satisfies Readonly<Record<string, Someone>>;
export type PersonId = keyof typeof PEOPLE;

class Asker extends Domain.RequestContext<Asker>()('Tools/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()('Tools/SignedIn', {
	error: NotAllowed,
	requiredForClient: true
}) {}
class MayRead extends RpcMiddleware.Service<MayRead, { requires: Asker }>()('Tools/MayRead', {
	error: NotAllowed
}) {}
class MayEdit extends RpcMiddleware.Service<MayEdit, { requires: Asker }>()('Tools/MayEdit', {
	error: NotAllowed
}) {}

const holds =
	({ lacks }: Someone) =>
	({ key }: Admin.Right) =>
		!lacks.some((lacked) => key === `Tools/${lacked}`);

const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Manual = Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' }));
const Picture = Schema.Struct({
	id: Schema.String,
	about: Schema.String,
	file: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: 1000 }))
});
const Photo = Schema.NullOr(Admin.Picture({ most: '5 MB' }));
const View = Schema.Struct({ id: Schema.String, from: Schema.String, photo: Photo });
const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	isHidden: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	manual: Manual,
	bill: Schema.NullOr(Admin.Attachment({ most: '1 MB' })),
	gallery: Admin.Parts(Picture, { title: 'about' }),
	photo: Photo,
	views: Admin.Parts(View, { title: 'from' })
});
const Renamed = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	isHidden: Tool.fields.isHidden,
	guide: Manual.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	bill: Tool.fields.bill,
	gallery: Tool.fields.gallery,
	photo: Tool.fields.photo,
	views: Tool.fields.views
});

export const SEALED = 'Sealed';
const stateOf = <const S extends string>(states: readonly ['new', ...S[]]) =>
	Schema.Literals(states).pipe(Schema.withDecodingDefaultKey(Effect.succeed('new' as const)));
const startsWith = (word: string) =>
	Schema.makeFilter(
		({ name }: { readonly name: string }) => name.startsWith(word) || `Name the file ${word}.`
	);
const RELEASES = {
	first: { schema: Tool, version: 0 },
	strict: {
		schema: Schema.Struct({
			...Tool.fields,
			manual: Schema.NullOr(
				Admin.Attachment({ accept: ['application/pdf'], most: 500 }).check(startsWith('Manual'))
			),
			photo: Schema.NullOr(Admin.Picture({ most: '1 MB' }).check(startsWith('Photo')))
		}),
		version: 0
	},
	renamed: { schema: Renamed, version: 1 },
	used: { schema: Schema.Struct({ ...Tool.fields, state: stateOf(['new', 'used']) }), version: 2 },
	broken: {
		schema: Schema.Struct({ ...Tool.fields, state: stateOf(['new', 'used', 'broken']) }),
		version: 2
	},
	unfilled: { schema: Schema.Struct({ ...Tool.fields, serial: Schema.String }), version: 3 },
	filled: {
		schema: Schema.Struct({
			...Tool.fields,
			serial: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('none')))
		}),
		version: 4
	}
};

export interface Release {
	readonly named?: keyof typeof RELEASES;
	readonly sweeps?: boolean;
}

const toolsAt = ({ named = 'first', sweeps = true }: Release) => {
	const schema = RELEASES[named].schema as typeof Tool;
	const renamed = named === 'renamed';
	class ToolHanded extends Domain.Event('ToolHanded', snapshotOf(schema)) {}
	class HandTool extends Domain.Command('HandTool', {
		middleware: [SignedIn, MayEdit],
		input: { id: Schema.String, paper: Manual },
		events: [ToolHanded],
		rejects: [RecordMissing, RecordArchived, FileRefused]
	}) {}
	class ToolRecord extends Records.Aggregate('Tool', {
		schema,
		right: MayEdit,
		deletes: MayEdit,
		sees: ({ isStaff }) => (isStaff ? {} : { isHidden: false }),
		access: {
			bill: { hidden: ({ person }) => !person.isStaff },
			photo: { hidden: ({ person, values }) => !person.isStaff && values.name === SEALED }
		},
		commands: [HandTool],
		decide: { HandTool: (_, { paper }) => ({ [renamed ? 'guide' : 'manual']: paper }) }
	}) {}
	class Tools extends Records.Resource('Tools', {
		from: ToolRecord,
		right: MayRead,
		title: 'name',
		search: ['name', 'manual', 'bill'],
		filters: renamed ? [] : ['manual', 'bill'],
		sorts: ['id'],
		version: RELEASES[named].version,
		imports: MayEdit
	}) {}
	const resources = Records.all(Tools);
	const kept = resources.policies.filter(({ policyName }) => sweeps || policyName !== 'ToolFiles');
	class Shed extends Domain.Model('Shed', {
		...resources,
		policies: kept as unknown as typeof resources.policies
	}) {}
	class ShedApi extends Domain.Api('ShedApi', { model: Shed }) {}
	return {
		ShedApi,
		ToolRecord,
		Tools,
		live: resources.guards.pipe(Layer.provideMerge(Shed.layer(resources.layer)))
	};
};

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		return yield* holds(yield* Asker)(right) ? effect : new NotAllowed();
	});
const guardsLive = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) =>
		Effect.provideService(effect, Asker, PEOPLE[headers['person'] as PersonId])
	),
	Layer.succeed(MayRead, allow(MayRead)),
	Layer.succeed(Records.People, {
		now: (id) => Effect.succeed(PEOPLE[id as PersonId] ?? null)
	}),
	Layer.succeed(MayEdit, allow(MayEdit))
);

export const makeBucket = () => {
	const files = new Set<string>();
	const opened: string[] = [];
	const state = { isDown: false, refused: 0, emptied: Effect.void };
	const address = (kind: string, key: string) =>
		Effect.sync(() => {
			opened.push(key);
			return Redacted.make(`https://files.test/${kind}/${key}`);
		});
	const removing = (within: (key: string) => boolean) =>
		Effect.suspend(() => {
			if (state.isDown) {
				state.refused += 1;
				return new FileStoreFailed({ during: 'remove', reason: 'it is down' });
			}
			for (const key of files) if (within(key)) files.delete(key);
			return Effect.void;
		});
	const store = checked({
		upload: ({ key, type }) =>
			Effect.map(address('upload', key), (address) => ({
				address,
				headers: { 'content-type': type }
			})),
		open: ({ key }) => address('open', key),
		head: () => Effect.succeed(null),
		remove: (key) => removing((held) => held === key),
		removeFolder: (folder) =>
			removing((held) => held.startsWith(`${folder}/`)).pipe(
				Effect.andThen(Effect.suspend(() => state.emptied))
			)
	});
	return { files, opened, state, store };
};

export const hostAt = (now: () => number) => {
	const { layer, control } = InMemory.make({ now });
	return { layer: Layer.merge(layer, WorkflowEngine.layerMemory), idle: control.idle };
};
type Host = ReturnType<typeof hostAt>['layer'];

export const openTools = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	files,
	host = hostAt(Date.now).layer,
	clock,
	...release
}: Release & {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly files: FileStore['Service'];
	readonly host?: Host;
	readonly clock?: Clock.Clock;
}) {
	const shed = toolsAt(release);
	const context = yield* Layer.build(
		shed.live.pipe(
			Layer.provide(host),
			Layer.provideMerge(Layer.succeed(FileStore, files)),
			Layer.provideMerge(store),
			Layer.provideMerge(guardsLive),
			Layer.provide(clock ? Layer.succeed(Clock.Clock, clock) : Layer.empty)
		)
	).pipe(Effect.provideService(Hosted, shed.ShedApi.model));
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const carry = (id: PersonId) =>
		RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
			next({ ...request, headers: Headers.set(request.headers, 'person', id) })
		);
	const as = (id: PersonId) => here(Effect.provide(shed.ShedApi.clientInProcess, carry(id)));
	const sourceAs = (id: PersonId) => {
		const { source, layer } = connect(shed.ShedApi);
		const connected = layer.pipe(
			Layer.provide(shed.ShedApi.layerClientInProcess),
			Layer.provide(carry(id))
		);
		return here(
			Effect.flatMap(Layer.build(connected), (context) =>
				Effect.provideContext(source(shed.Tools), context)
			)
		);
	};
	return { ...shed, context, here, as, sourceAs, ada: yield* as('ada') };
});
export type OpenTools = Effect.Success<ReturnType<typeof openTools>>;
type Client = OpenTools['ada'];

export const keyIn = (id: string, name: string) => `${folderOf('Tool', id)}/${name}`;

export const PDF = { type: 'application/pdf', size: 900 } as const;
export const PNG = { type: 'image/png', size: 300 } as const;

export const PHOTO = { type: 'image/webp', size: 4_000_000 } as const;
export const SMALL = 12_000;

type FilePath = 'manual' | 'bill' | 'gallery.file';
export const requested = Effect.fn(function* (
	client: Client,
	id: string,
	field: FilePath = 'manual',
	name = `${field}.pdf`
) {
	const about = field === 'gallery.file' ? PNG : PDF;
	const { reply } = yield* client.RequestToolFile({ id, field, ...about });
	return { key: reply.key, name, ...about };
});

export const pictured = Effect.fn(function* (
	client: Client,
	id: string,
	field: 'photo' | 'views.photo' = 'photo'
) {
	const { reply } = yield* client.RequestToolFile({ id, field, ...PHOTO, small: SMALL });
	return { key: reply.key, name: 'Front.webp', ...PHOTO };
});

export const NOTHING = { added: [], changed: {}, removed: [], order: [], moved: false } as const;
export const EMPTY = {
	name: 'Drill',
	manual: null,
	bill: null,
	gallery: [],
	photo: null,
	views: []
} as const;
