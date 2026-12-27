import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Headers from 'effect/http/Headers';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	connect,
	FieldClosed,
	RecordArchived,
	RecordMissing,
	recordsOf,
	RecordStore,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';

export const People = {
	ada: { id: 'ada', name: 'Ada', role: 'staff', team: 'red' },
	bo: { id: 'bo', name: 'Bo', role: 'staff' },
	gil: { id: 'gil', name: 'Gil', role: 'guest' },
	kim: { id: 'kim', name: 'Kim', role: 'nobody' },
	pia: { id: 'pia', name: 'Pia', role: 'visitor' }
} as const;
export type PersonId = keyof typeof People;

const Someone = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	role: Schema.Literals(['staff', 'guest', 'nobody', 'visitor']),
	team: Schema.optional(Schema.String)
});
type Someone = typeof Someone.Type;

export class Asker extends Domain.RequestContext<Asker>()('Workshop/Asker', Someone) {}
class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: Asker }>()(
	'Workshop/SignedIn',
	{
		error: NotAllowed,
		requiredForClient: true
	}
) {}
export class MayBorrow extends RpcMiddleware.Service<MayBorrow, { requires: Asker }>()(
	'Workshop/MayBorrow',
	{ error: NotAllowed }
) {}

export class MaySeeShelves extends RpcMiddleware.Service<MaySeeShelves, { requires: Asker }>()(
	'Workshop/MaySeeShelves',
	{ error: NotAllowed }
) {}

export const holds =
	({ role }: Someone) =>
	(right: Admin.Right) =>
		right === MayBorrow
			? role !== 'nobody'
			: right !== MaySeeShelves || role === 'staff' || role === 'guest';

export const Records = recordsOf({ session: SignedIn, person: Asker, holds });

const Shelf = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	locked: Schema.Boolean
});

export const shelfNameRule: { current: Admin.Rule<Someone, typeof Shelf.Type> } = {
	current: { readOnly: ({ values }) => values.id !== undefined }
};

class ShelfRecord extends Records.Aggregate('Shelf', {
	schema: Shelf,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { OR: [{ locked: false }, { name: 'Lobby' }] }),
	access: {
		get name() {
			return shelfNameRule.current;
		}
	}
}) {}

class Shelves extends Records.Resource('Shelves', {
	from: ShelfRecord,
	right: MaySeeShelves,
	title: 'name',
	search: ['name'],
	filters: ['name'],
	sorts: ['name']
}) {}

const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String.check(Schema.isNonEmpty()),
	shelfId: Schema.String.pipe(Admin.refersTo(() => ShelfRecord.schema)),
	price: Schema.NullOr(Schema.Int),
	supplier: Schema.String,
	note: Schema.NullOr(Schema.String),
	secret: Schema.Boolean
});

const staffOnly = {
	hidden: ({ person }: { readonly person: Someone }) => person.role !== 'staff'
};

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const none = Effect.succeed([]);
const Brand = Schema.Struct({
	...Named.fields,
	soldIn: Admin.Choices({ web: 'Web shop', store: 'Store', fair: 'Fair' }).pipe(
		Schema.withDecodingDefaultKey(none)
	),
	tags: Admin.Tags({ most: 60 }).pipe(Schema.withDecodingDefaultKey(none)),
	rumours: Admin.Tags({ most: 3 }).pipe(Schema.withDecodingDefaultKey(none)),
	secret: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
class BrandRecord extends Records.Aggregate('Brand', {
	schema: Brand,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: { rumours: staffOnly }
}) {}
const Labelled = Schema.Struct({
	...Named.fields,
	tone: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('calm')))
}).check(
	Schema.makeFilter(({ id, name }) => id !== name || 'The name says more than the ID.'),
	Schema.makeFilter(({ name, tone }) => name !== 'Loud' || tone !== 'calm' || 'Loud is not calm.'),
	Schema.makeFilter(({ name }) => name.length < 20 || `"${name}" is too long.`)
);
class LabelExtended extends Domain.Event('LabelExtended', snapshotOf(Labelled)) {}
class ExtendLabel extends Domain.Command('ExtendLabel', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String, name: Schema.String },
	events: [LabelExtended],
	rejects: [RecordMissing, RecordUnfit]
}) {}
class LabelRecord extends Records.Aggregate('Label', {
	schema: Labelled,
	right: MayBorrow,
	commands: [ExtendLabel],
	decide: { ExtendLabel: (label, { name }) => ({ name: `${label.name}${name}` }) }
}) {}
class Brands extends Records.Resource('Brands', {
	from: BrandRecord,
	right: { list: MaySeeShelves, record: MayBorrow },
	title: 'name',
	search: ['name', 'tags']
}) {}
export class Labels extends Records.Resource('Labels', {
	from: LabelRecord,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'name'
}) {}

const Ticket = Schema.Struct({ id: Schema.String, code: Schema.String, series: Schema.String });
class TicketRecord extends Records.Aggregate('Ticket', {
	schema: Ticket,
	right: MayBorrow,
	access: {
		code: { readOnly: ({ values }) => values.code !== '' },
		series: { readOnly: ({ values }) => values.id !== undefined }
	}
}) {}

const Time = Schema.NullOr(Schema.Int).annotate({ admin: { kind: 'dateTime' } });
const Crate = Schema.Struct({
	id: Schema.String,
	shelfId: Schema.String.pipe(
		Admin.refersTo(() => ShelfRecord.schema),
		Schema.withDecodingDefaultKey(Effect.succeed('open'))
	),
	insideId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: (): Admin.RecordSchema => CrateRecord.schema }
	}),
	came: Time,
	left: Time
});
class CrateRecord extends Records.Aggregate('Crate', {
	schema: Crate,
	right: MayBorrow,
	access: { shelfId: { readOnly: ({ person }) => person.role === 'guest' }, left: staffOnly }
}) {}
export class Crates extends Records.Resource('Crates', {
	from: CrateRecord,
	right: MayBorrow,
	title: 'id',
	filters: ['came', 'left']
}) {}
export class CratesPerShelf extends Admin.Metric('CratesPerShelf', {
	of: Crates,
	period: 'came',
	by: 'shelfId'
}) {}

const Plan = Schema.Struct({
	id: Schema.String.check(Schema.isPattern(/^P-/)),
	name: Schema.String,
	team: Schema.String,
	brandId: Schema.NullOr(Schema.String).annotate({
		admin: { relation: () => BrandRecord.schema }
	}),
	stage: Schema.Literals(['draft', 'final']).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed('draft'))
	),
	budget: Schema.Int,
	code: Schema.String
});
const ofTheRedTeam: Admin.Rule<Someone, typeof Plan.Type> = {
	hidden: ({ person, values }) => person.role !== 'staff' && values.team !== 'red'
};

type PlanRule = (person: Someone) => Domain.Filter<typeof Plan.Type>;
export const planRule: { current: PlanRule } = { current: () => ({}) };

class PlanRecord extends Records.Aggregate('Plan', {
	schema: Plan,
	right: MayBorrow,
	sees: (person) => planRule.current(person),
	access: {
		stage: { hidden: ({ person }) => person.role === 'guest' },
		budget: ofTheRedTeam,
		code: ofTheRedTeam
	}
}) {}
class Plans extends Records.Resource('Plans', {
	from: PlanRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name', 'code'],
	sorts: ['name', 'budget'],
	filters: ['stage', 'code']
}) {}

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

class ToolRestored extends Domain.Event('ToolRestored', snapshotOf(Tool)) {}
class ToolLent extends Domain.Event('ToolLent', snapshotOf(Tool)) {}
class NothingToLend extends Domain.Rejection('NothingToLend') {}

const guards = [SignedIn, MayBorrow] as const;

class RestoreTool extends Domain.Command('RestoreTool', {
	middleware: guards,
	input: { id: Schema.String },
	events: [ToolRestored],
	rejects: [RecordMissing]
}) {}

class LendTool extends Domain.Command('LendTool', {
	middleware: guards,
	input: { id: Schema.String, to: Schema.String },
	events: [ToolLent],
	rejects: [RecordMissing, RecordArchived, NothingToLend]
}) {}

class ToolMoved extends Domain.Event('ToolMoved', snapshotOf(Tool)) {}
class MoveTool extends Domain.Command('MoveTool', {
	middleware: guards,
	input: {
		id: Schema.String,
		to: Schema.String.annotate({ admin: { relation: () => ShelfRecord.schema } })
	},
	events: [ToolMoved],
	rejects: [RecordMissing, RecordArchived, ReferenceRefused]
}) {}

class ToolRefitted extends Domain.Event('ToolRefitted', snapshotOf(Tool)) {}
class RefitTool extends Domain.Command('RefitTool', {
	middleware: guards,
	input: {
		id: Schema.String,
		note: Schema.NullOr(Schema.String),
		more: Schema.optionalKey(
			Schema.Struct({
				name: Schema.optionalKey(Schema.String),
				shelfId: Schema.optionalKey(Schema.String),
				price: Schema.optionalKey(Schema.NullOr(Schema.Int))
			})
		)
	},
	events: [ToolRefitted],
	rejects: [RecordMissing, RecordArchived, FieldClosed, ReferenceRefused]
}) {}

class ToolRecord extends Records.Aggregate('Tool', {
	schema: Tool,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: {
		price: staffOnly,
		supplier: staffOnly,
		note: {
			readOnly: ({ values }) =>
				values.name === 'Sealed' || values.note?.startsWith('lent to the museum') === true
		}
	},
	commands: [RestoreTool, LendTool, MoveTool, RefitTool],
	decide: {
		RestoreTool: () => ({ archived: false }),
		LendTool: Effect.fn(function* ({ note }, { to }) {
			if (note === 'broken') return yield* new NothingToLend();
			const { name } = yield* Asker;
			return { note: `lent to ${to} by ${name}` };
		}),
		MoveTool: (_, { to }) => ({ shelfId: to }),
		RefitTool: (_, { note, more }) => ({ note, ...more })
	}
}) {}

class Restore extends Admin.Action('Restore', {
	command: RestoreTool,
	right: MayBorrow,
	on: ToolRecord.schema,
	title: 'Restore',
	when: { archived: [true] },
	given: { id: 'id' },
	sets: { archived: false }
}) {}

class Lend extends Admin.Action('Lend', {
	command: LendTool,
	right: MayBorrow,
	on: ToolRecord.schema,
	title: 'Lend',
	when: { archived: [false] },
	blockedBy: ({ note }) => (note === 'broken' ? new NothingToLend() : undefined),
	given: { id: 'id' }
}) {}

class Move extends Admin.Action('Move', {
	command: MoveTool,
	right: MayBorrow,
	on: ToolRecord.schema,
	title: 'Move',
	when: { archived: [false] },
	given: { id: 'id' }
}) {}

export class Tools extends Records.Resource('Tools', {
	from: ToolRecord,
	right: MayBorrow,
	title: 'name',
	search: ['name', 'shelfId', 'supplier'],
	filters: ['secret', 'supplier'],
	sorts: ['name', 'price', 'note'],
	actions: [Lend, Restore, Move]
}) {}

export class ToolsPerShelf extends Admin.Metric('ToolsPerShelf', { of: Tools, by: 'shelfId' }) {}
export class Stock extends Admin.Dashboard('Stock', {
	metrics: [ToolsPerShelf],
	startsWith: 'last 30 days'
}) {}

const Key = Schema.Struct({ id: Schema.String, label: Schema.String, spare: Schema.Boolean });
const cut = { made: Key, by: Schema.Struct({ id: Schema.String, name: Schema.String }) };
export class KeyCut extends Domain.Event('KeyCut', cut) {}
export class KeyMelted extends Domain.Event('KeyMelted', cut) {}

export const KeyRules = Records.Rules({
	schema: Key,
	checks: Admin.checksOf(
		Key.check(
			Schema.makeFilter(
				({ label, spare }) =>
					!spare || label.length > 3 || { path: ['label'], issue: 'This key is a spare one.' }
			)
		)
	),
	access: { label: { readOnly: ({ values }) => (values.label ?? '') !== '' } }
});

export class LabelKey extends Domain.Command('LabelKey', {
	middleware: guards,
	input: { ringId: Schema.String, id: Schema.String, label: Schema.String },
	events: [KeyCut],
	rejects: [FieldClosed]
}) {}

export class KeyRing extends Domain.Aggregate('Key', {
	id: Schema.String,
	state: Schema.Record(Schema.String, Key),
	initial: {},
	events: [KeyMelted],
	commands: [LabelKey],
	keyOf: ({ ringId }) => ringId,
	decide: {
		LabelKey: Effect.fn(function* (keys, { id, label }) {
			const stored = keys[id] ?? null;
			yield* KeyRules.checkOpen(stored, { label });
			const { name, id: by } = yield* Asker;
			return [new KeyCut({ made: { id, spare: false, ...stored, label }, by: { id: by, name } })];
		})
	},
	evolve: {
		KeyCut: (keys, { made }) => ({ ...keys, [made.id]: made }),
		KeyMelted: (keys) => keys
	}
}) {}

export class Keys extends Records.Resource('Keys', {
	from: Records.ByHand({
		...KeyRules,
		sees: ({ role }) => (role === 'staff' ? {} : { spare: false }),
		aggregate: KeyRing,
		record: ({ made }) => made,
		removedBy: ['KeyMelted'],
		message: ({ _tag }) => (_tag === 'KeyMelted' ? 'Melted down' : null)
	}),
	right: MayBorrow,
	title: 'label',
	search: ['label'],
	sorts: ['label']
}) {}

const resources = Records.all(Shelves, Tools, Keys, Brands, Labels, Crates, Plans, Signs);

class Workshop extends Domain.Model('Workshop', {
	...resources,
	aggregates: [...resources.aggregates, TicketRecord],
	decisions: [...resources.decisions, ...TicketRecord.decisions]
}) {}

class WorkshopApi extends Domain.Api('WorkshopApi', { model: Workshop }) {}

const workshop = connect(WorkshopApi);

const allow = (right: Admin.Right) =>
	Effect.fn(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
		const person = yield* Asker;
		return yield* holds(person)(right) ? effect : new NotAllowed();
	});

export const guardsLive = Layer.mergeAll(
	Layer.succeed(SignedIn, (effect, { headers }) => {
		const person = People[headers['person'] as PersonId];
		return Effect.provideService(effect, Asker, person);
	}),
	Layer.succeed(MayBorrow, allow(MayBorrow)),
	Layer.succeed(MaySeeShelves, allow(MaySeeShelves))
);

export const carry = (person: PersonId) =>
	RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
		next({ ...request, headers: Headers.set(request.headers, 'person', person) })
	);

export const openWorkshop = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory,
	rights: typeof guardsLive = guardsLive
) {
	const context = yield* Layer.build(
		Workshop.layer(resources.layer).pipe(
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, rights))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	return {
		context,
		as: (person: PersonId) =>
			Effect.gen(function* () {
				const client = yield* Effect.provide(WorkshopApi.clientInProcess, carry(person));
				const sources = yield* Effect.all({
					shelves: workshop.source(Shelves),
					tools: workshop.source(Tools),
					keys: workshop.source(Keys),
					crates: workshop.source(Crates),
					plans: workshop.source(Plans),
					signs: workshop.source(Signs),
					brands: workshop.source(Brands)
				}).pipe(
					Effect.provide(
						yield* Layer.build(
							workshop.layer.pipe(
								Layer.provide(WorkshopApi.layerClientInProcess),
								Layer.provide(carry(person))
							)
						)
					)
				);
				return { client, ...sources };
			}).pipe(Effect.provideContext(context))
	};
});
