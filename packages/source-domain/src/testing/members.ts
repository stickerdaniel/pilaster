import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Admin from '#repo/core/internal';
import {
	FieldClosed,
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordTaken,
	RecordUnfit,
	ReferenceRefused,
	snapshotOf
} from '../index.ts';
import { listedFor } from '../origin.ts';
import { isFull } from '../full-live.ts';
import { PilasterTaken, placeOf, type Unique } from '../taken.ts';
import type { Ending } from './ending.ts';
import { openPlaces } from './erasing.ts';
import { Hosted } from './hosted.ts';
import { oneProcessWith, type Seams } from './one-process.ts';
import { tablesIn } from './postgres.ts';
import type { makeTime } from './time.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	SignedIn,
	type PersonId
} from './workshop.ts';

const Crew = Schema.Struct({ id: Schema.String, name: Schema.String });
class CrewRecord extends Records.Aggregate('Crew', { schema: Crew, right: MaySeeShelves }) {}
class Crews extends Records.Resource('Crews', {
	from: CrewRecord,
	right: MaySeeShelves,
	title: 'name'
}) {}

const none = Effect.succeed(null);
const Member = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	email: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	number: Schema.NullOr(Schema.Int).pipe(Schema.withDecodingDefaultKey(none)),
	crewId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => CrewRecord.schema))).pipe(
		Schema.withDecodingDefaultKey(none)
	),
	hidden: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
type Member = typeof Member.Type;

interface Release {
	readonly name?: string;
	readonly listName?: string;
	readonly isUnique?: boolean;
	readonly unique?: readonly Unique[];
	readonly version?: number;
}

const membersAt = ({
	name = 'Member',
	listName = `${name}s`,
	isUnique = true,
	unique = ['email', 'number'],
	version = 0
}: Release) => {
	class Moved extends Domain.Event(`${name}Moved` as 'MemberMoved', snapshotOf(Member)) {}
	const move = `Move${name}` as 'MoveMember';
	class Move extends Domain.Command(move, {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String, email: Schema.String },
		events: [Moved],
		rejects: [RecordMissing, RecordArchived, RecordUnfit, RecordTaken]
	}) {}
	class Guessed extends Domain.Event(`${name}Guessed` as 'MemberGuessed', snapshotOf(Member)) {}
	const guess = `Guess${name}` as 'GuessMember';
	class Guess extends Domain.Command(guess, {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String },
		events: [Guessed],
		rejects: [RecordMissing, RecordArchived, RecordUnfit, ReferenceRefused]
	}) {}
	class Seated extends Domain.Event(`${name}Seated` as 'MemberSeated', snapshotOf(Member)) {}
	const seating = {
		middleware: [SignedIn, MaySeeShelves],
		events: [Seated],
		rejects: [
			RecordMissing,
			RecordArchived,
			RecordUnfit,
			ReferenceRefused,
			RecordTaken,
			FieldClosed
		]
	} as const;
	const crewId = Schema.NullOr(Schema.String);
	const seat = `Seat${name}` as 'SeatMember';
	class Seat extends Domain.Command(seat, {
		...seating,
		input: { id: Schema.String, number: Schema.NullOr(Schema.Int), crewId }
	}) {}
	const join = `Join${name}` as 'JoinMember';
	class Join extends Domain.Command(join, { ...seating, input: { id: Schema.String, crewId } }) {}
	class MemberRecord extends Records.Aggregate(name as 'Member', {
		schema: Member,
		right: MayBorrow,
		deletes: MaySeeShelves,
		sees: ({ role }) => (role === 'staff' ? {} : { hidden: false }),
		access: { number: { readOnly: ({ person }) => person.role === 'guest' } },
		commands: [Move, Guess, Seat, Join],
		decide: {
			[move]: (_: Member, { email }: { readonly email: string }) => ({ email }),
			[guess]: (record: Member) => ({ email: `${record.name}@club.test` }),
			[seat]: (_: Member, { number, crewId }: Pick<Member, 'number' | 'crewId'>) => ({
				number,
				crewId
			}),
			[join]: (_: Member, { crewId }: Pick<Member, 'crewId'>) => ({ crewId })
		},
		...(isUnique && { unique: unique as ['email', 'number'] })
	}) {}
	class Members extends Records.Resource(listName as 'Members', {
		from: MemberRecord,
		version,
		right: MaySeeShelves,
		title: 'name',
		sorts: ['name'],
		imports: MaySeeShelves,
		onMany: ['Archive', 'Restore'],
		actions: [
			Admin.Action(move, {
				command: Move,
				right: MaySeeShelves,
				title: 'Move',
				on: MemberRecord.schema,
				given: { id: 'id' },
				many: true
			})
		]
	}) {}
	const resources = Records.all(Crews, Members);
	class Club extends Domain.Model('Club', resources) {}
	class ClubApi extends Domain.Api('ClubApi', { model: Club }) {}
	const live = resources.guards.pipe(
		Layer.provideMerge(Club.layer(resources.layer)),
		Layer.provideMerge(guardsLive)
	);
	return { ClubApi, MemberRecord, Members, MoveMember: Move, live };
};

const calledAs = <Client extends object>(name: string, client: Client): Client =>
	new Proxy(client, {
		get: (_, tag) => Reflect.get(client, String(tag).replace('Member', name)) as unknown
	});

export const openMembers = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host = Domain.InMemory as unknown as Layer.Layer<never>,
	isEarly = false,
	...release
}: Release & {
	readonly isEarly?: boolean;
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: Layer.Layer<never>;
} = {}) {
	const { name = 'Member', isUnique = true } = release;
	const { ClubApi, live, MemberRecord, Members, MoveMember } = membersAt(release);
	const context = yield* Layer.build(
		live.pipe(Layer.provide(host as typeof Domain.InMemory), Layer.provideMerge(store))
	).pipe(
		Effect.provideService(Hosted, ClubApi.model),
		Effect.provideService(References.MinimumLogLevel, 'Warn')
	);
	const as = (person: PersonId) =>
		ClubApi.clientInProcess.pipe(
			Effect.provide(carry(person)),
			Effect.provideContext(context),
			Effect.map((client) => calledAs(name, client))
		);
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const claimed = (email: string) =>
		here(
			Effect.flatMap(PilasterTaken, (taken) =>
				taken.get(placeOf(name, { fields: ['email'], exact: [] }, email))
			)
		);
	const recordOf = (id: string) =>
		here(
			Effect.flatMap(MemberRecord, (records) =>
				Effect.map(
					records.get(id),
					(held) => (held as { readonly record?: Member } | null)?.record ?? null
				)
			)
		);
	const holdersOf = (email: string, ids: readonly string[]) =>
		Effect.map(Effect.forEach(ids, recordOf), (records) =>
			records.flatMap((record) => (record?.email === email ? [record.id] : []))
		);
	const listed = listedFor(MemberRecord.schema);
	if (listed && isUnique && !isEarly)
		yield* here(isFull(listed)).pipe(
			Effect.repeat({ until: (isDone) => isDone, schedule: Schedule.spaced('10 millis') }),
			Effect.timeout('50 seconds')
		);
	const ended = (id: string) =>
		ada.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('30 seconds')
		);
	return {
		ended,
		ada,
		bo,
		gil,
		pia,
		here,
		claimed,
		recordOf,
		holdersOf,
		MemberRecord,
		Members,
		MoveMember
	};
});
export type OpenMembers = Effect.Success<ReturnType<typeof openMembers>>;
export type Jump = Effect.Success<typeof makeTime>['jump'];

type Changed = (store: RecordStore['Service']) => Partial<RecordStore['Service']>;
export const storeWith = (change: Changed) => (store: Layer.Layer<RecordStore, unknown>) =>
	Layer.effect(
		RecordStore,
		Effect.map(RecordStore, (held) => RecordStore.of({ ...held, ...change(held) }))
	).pipe(Layer.provide(store));

export const rowsHeld = (isOpen: Deferred.Deferred<void>) =>
	storeWith(({ table }) => ({
		table: (shape) =>
			Effect.map(table(shape), (opened) => ({
				...opened,
				write: (writes) => Effect.andThen(Deferred.await(isOpen), opened.write(writes))
			}))
	}));

export const refusedOnceFull = (
	{ ada }: OpenMembers,
	member: Parameters<OpenMembers['ada']['CreateMember']>[0]
) =>
	Effect.flip(ada.CreateMember(member)).pipe(
		Effect.repeat({
			until: (end) => !('reason' in end),
			schedule: Schedule.spaced('500 millis')
		})
	);

export const startImport = Effect.fnUntraced(function* (
	{ ada, Members }: OpenMembers,
	id: string,
	values: ReadonlyArray<{ readonly name: string; readonly email: string }>
) {
	const checked = yield* ada.PilasterImportCheck({
		of: Members.resourceName,
		rows: values.map((each, at) => ({
			line: at + 2,
			id: null,
			own: `row-${at + 2}`,
			values: each,
			names: {},
			unread: []
		}))
	});
	yield* ada.MemberImport({
		id,
		file: 'members.csv',
		columns: ['Name', 'Email'],
		rows: values.length,
		parts: 1,
		existing: 'change'
	});
	yield* ada.PilasterImportRows({
		id,
		part: 0,
		rows: checked.map(({ line, id, revision, met }, at) => ({
			line,
			id,
			revision,
			met,
			values: values[at] as never,
			cells: [],
			reason: null
		}))
	});
	return checked;
});

interface Serving extends Release, Partial<Pick<Seams, 'hold' | 'isOff'>> {
	readonly isEarly?: boolean;
	readonly ending?: Ending;
	readonly storeOver?: (
		store: Layer.Layer<RecordStore, unknown>
	) => Layer.Layer<RecordStore, unknown>;
}

const endingIn = ({ layerStore }: Ending, plain: Layer.Layer<RecordStore, unknown>) =>
	Layer.effect(
		RecordStore,
		Effect.gen(function* () {
			const { journalOf } = yield* RecordStore;
			const held = Context.get(yield* Layer.build(layerStore), RecordStore);
			return RecordStore.of({ ...held, journalOf });
		})
	).pipe(Layer.provide(plain));

export const clubOn = Effect.fnUntraced(function* (
	postgres: Parameters<typeof openPlaces>[0],
	sort: Release = {}
) {
	const { database } = yield* openPlaces(postgres);
	return Effect.fnUntraced(function* ({
		ending,
		hold,
		isOff,
		storeOver = (store) => store,
		...release
	}: Serving = {}) {
		const server = yield* Scope.make();
		const stop = Scope.close(server, Exit.void);
		yield* Effect.addFinalizer(() => stop);
		const plain = storeOver(tablesIn(database));
		const opened = yield* openMembers({
			...sort,
			...release,
			store: ending ? endingIn(ending, plain) : plain,
			host: oneProcessWith({
				...ending?.seams,
				...(hold && { hold }),
				...(isOff && { isOff })
			}).pipe(Layer.provide(database), Layer.orDie) as never
		}).pipe(Scope.provide(server));
		return { ...opened, stop };
	});
});

interface Sort {
	readonly label: string;
	readonly name: string;
	readonly crew: string | null;
	readonly unique?: readonly Unique[];
}

export const SORTS: readonly Sort[] = [
	{ label: 'its name before the claim', name: 'Member', crew: null },
	{ label: 'its name after the claim', name: 'Visitor', crew: null },
	{ label: 'its name before the claim, with a crew', name: 'Member', crew: 'red' },
	{ label: 'its name after the claim, with a crew', name: 'Visitor', crew: 'red' }
];

const inCrew = { crew: 'red', unique: [['email', 'crewId']] } as const;
export const TOGETHER: readonly Sort[] = [
	{ label: 'its name before the claim, unique in its crew', name: 'Member', ...inCrew },
	{ label: 'its name after the claim, unique in its crew', name: 'Visitor', ...inCrew }
];

export const withCrew = ({ crew }: Sort) => ({
	crewThere: ({ ada }: Pick<OpenMembers, 'ada'>) =>
		crew === null ? Effect.void : Effect.asVoid(ada.CreateCrew({ id: crew, name: crew })),
	holding: (email: string) => ({ email, ...(crew !== null && { crewId: crew }) })
});
