import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	RecordArchived,
	RecordMissing,
	RecordStore,
	RecordTaken,
	RecordUnfit,
	snapshotOf
} from '../index.ts';
import { PilasterTaken } from '../taken.ts';
import { carry, guardsLive, MaySeeShelves, Records, SignedIn, type PersonId } from './workshop.ts';

const Member = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	email: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	number: Schema.NullOr(Schema.Int).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
	team: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	hidden: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});

const membersAt = ({ isUnique = true }: { readonly isUnique?: boolean }) => {
	class MemberMoved extends Domain.Event('MemberMoved', snapshotOf(Member)) {}
	class MoveMember extends Domain.Command('MoveMember', {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String, email: Schema.String },
		events: [MemberMoved],
		rejects: [RecordMissing, RecordArchived, RecordUnfit, RecordTaken]
	}) {}
	class MemberGuessed extends Domain.Event('MemberGuessed', snapshotOf(Member)) {}
	class GuessMember extends Domain.Command('GuessMember', {
		middleware: [SignedIn, MaySeeShelves],
		input: { id: Schema.String },
		events: [MemberGuessed],
		rejects: [RecordMissing, RecordArchived, RecordUnfit]
	}) {}
	class MemberRecord extends Records.Aggregate('Member', {
		schema: Member,
		right: MaySeeShelves,
		deletes: MaySeeShelves,
		sees: ({ role }) => (role === 'staff' ? {} : { hidden: false }),
		access: { number: { readOnly: ({ person }) => person.role === 'guest' } },
		commands: [MoveMember, GuessMember],
		decide: {
			MoveMember: (_, { email }) => ({ email }),
			GuessMember: ({ name }) => ({ email: `${name}@club.test` })
		},
		...(isUnique && { unique: ['email', ['number', 'team']] })
	}) {}
	const Move = Admin.Action('MoveMember', {
		command: MoveMember,
		right: MaySeeShelves,
		title: 'Move',
		on: MemberRecord.schema,
		given: { id: 'id' },
		many: true
	});
	class Members extends Records.Resource('Members', {
		from: MemberRecord,
		right: MaySeeShelves,
		title: 'name',
		sorts: ['name'],
		imports: MaySeeShelves,
		onMany: ['Archive', 'Restore'],
		actions: [Move]
	}) {}
	const resources = Records.all(Members);
	class Club extends Domain.Model('Club', resources) {}
	class ClubApi extends Domain.Api('ClubApi', { model: Club }) {}
	const live = resources.guards.pipe(
		Layer.provideMerge(Club.layer(resources.layer)),
		Layer.provideMerge(guardsLive)
	);
	return { ClubApi, MemberRecord, Members, live };
};

export const openMembers = Effect.fn(function* ({
	store = RecordStore.layerMemory,
	host = Domain.InMemory as unknown as Layer.Layer<never>,
	...release
}: {
	readonly store?: Layer.Layer<RecordStore, unknown>;
	readonly host?: Layer.Layer<never>;
	readonly isUnique?: boolean;
} = {}) {
	const { ClubApi, live, MemberRecord, Members } = membersAt(release);
	const context = yield* Layer.build(
		live.pipe(Layer.provide(host as typeof Domain.InMemory), Layer.provideMerge(store))
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		ClubApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const [ada, bo, gil] = yield* Effect.all([as('ada'), as('bo'), as('gil')]);
	const here = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, context);
	const claimed = (place: string) =>
		here(Effect.flatMap(PilasterTaken, (taken) => taken.get(place)));
	const emailOf = (id: string) =>
		here(
			Effect.flatMap(MemberRecord, (records) =>
				Effect.map(
					records.get(id),
					(held) => (held as { readonly record?: typeof Member.Type } | null)?.record?.email ?? null
				)
			)
		);
	const ended = (id: string) =>
		ada.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('30 seconds')
		);
	return { ended, ada, bo, gil, here, as, claimed, emailOf, MemberRecord, Members };
});
export type OpenMembers = Effect.Success<ReturnType<typeof openMembers>>;
