import * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { refuse, type RecordSchema, type Right } from '#repo/core';
import {
	changesOf,
	inputsOf,
	recordOf,
	snapshotOf,
	type Actor,
	type Flat,
	type Recorded
} from './flat.ts';
import {
	FieldClosed,
	RecordArchived,
	RecordExists,
	RecordMissing,
	RecordOutOfSight,
	Touch
} from './refusals.ts';
import {
	closedAmong,
	isInSight,
	outOfSightBy,
	seenPartOf,
	type AnyRecord,
	type Rules
} from './sight.ts';

export interface Setup<Session extends Right, Person extends Actor> {
	readonly session: Session;
	readonly person: Context.Key<unknown, Person>;
	readonly holds: (person: Person) => (right: Right) => boolean;
}

type OwnCommand = Domain.Command.Any & { readonly Type: { readonly id: string } };

type Answer<S extends RecordSchema, C extends OwnCommand> =
	Partial<Omit<Recorded<S>['Type'], 'id' | 'revision'>> | C['rejects'][number]['Type'];

type Decide<S extends RecordSchema, Cs extends readonly OwnCommand[]> = {
	readonly [C in Cs[number] as C['tag']]: (
		record: Recorded<S>['Type'],
		command: C['Type']
	) =>
		| Answer<S, C>
		| Effect.Effect<Answer<S, C>, C['rejects'][number]['Type'], Domain.Command.ContextOf<C>>;
};

interface Options<
	S extends RecordSchema,
	W extends Right,
	Person,
	Cs extends readonly OwnCommand[]
> extends Rules<Recorded<S>, Person> {
	readonly schema: S & Flat<S>;
	readonly right: W;
	readonly commands?: Cs;
	readonly decide?: Decide<S, Cs>;
}

interface Held {
	readonly record: AnyRecord & { readonly revision: number; readonly archived: boolean };
	readonly touched: readonly Touch[];
	readonly archivedBy: string | null;
}

interface Snapshot {
	readonly record: Held['record'];
	readonly by: Actor;
}

type Known<C> = Extract<C, Domain.Command.Any>;

type EventClass = new (snapshot: Snapshot) => object;

const partOf = <S extends RecordSchema>({ fields }: S) =>
	Schema.Struct(Struct.map(fields, Schema.optionalKey)) as unknown as Schema.Codec<
		Partial<S['Type']>
	>;

const evolveWith =
	(fields: readonly string[]) =>
	(held: Held | null, { record, by }: Snapshot): Held => {
		const touched = held ? fields.filter((field) => held.record[field] !== record[field]) : [];
		return {
			record,
			touched: [
				...(held?.touched ?? []).filter(({ field }) => !touched.includes(field)),
				...touched.map((field) => ({ field, by: by.name, revision: record.revision }))
			],
			archivedBy: record.archived ? (held?.archivedBy ?? by.name) : null
		};
	};

const checkOwn = (command: Domain.Command.Any) => {
	const [event, ...others] = command.events;
	const fits =
		event &&
		others.length === 0 &&
		command.rejects.includes(RecordMissing) &&
		'id' in (command as unknown as { readonly fields: object }).fields;
	if (!fits)
		refuse(
			`${command.tag} needs the input id, one event made with snapshotOf and the rejection RecordMissing`
		);
};

const buildAggregate = <
	const N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person extends Actor,
	const Cs extends readonly OwnCommand[]
>(
	{ session, person: asker }: Setup<Session, Person>,
	name: N,
	options: Options<S, W, Person, Cs>
) => {
	const { right, sees, access, commands = [], decide = {} } = options;
	const asking = asker as Context.Key<never, Person>;
	const schema: S = options.schema;
	const record = recordOf<S>(options.schema);
	const snapshot = snapshotOf<S>(options.schema);
	const middleware = [...new Set<Right>([session, right])] as unknown as readonly [Session, W];
	const changes = changesOf(schema);
	const editable = Object.keys(changes);
	const reply = { record: Schema.NullOr(partOf(record)) };
	const guarded = { schema: record, sees, access } as never;
	commands.forEach(checkOwn);

	const ChangedMeanwhile = Domain.Rejection('ChangedMeanwhile', {
		record: partOf(record),
		changes: Schema.Array(Touch)
	});
	const Created = Domain.Event(`${name}Created` as `${N}Created`, snapshot);
	const Updated = Domain.Event(`${name}Updated` as `${N}Updated`, snapshot);
	const Archived = Domain.Event(`${name}Archived` as `${N}Archived`, snapshot);

	const Create = Domain.Command(`Create${name}` as `Create${N}`, {
		middleware,
		input: { id: Schema.String, ...inputsOf(schema) },
		events: [Created],
		rejects: [RecordExists, FieldClosed, RecordOutOfSight],
		reply
	});
	const Update = Domain.Command(`Update${name}` as `Update${N}`, {
		middleware,
		input: {
			id: Schema.String,
			revision: Schema.Int,
			changes: Schema.Struct(changes)
		},
		events: [Updated],
		rejects: [RecordMissing, RecordArchived, ChangedMeanwhile, FieldClosed, RecordOutOfSight],
		reply
	});
	const Archive = Domain.Command(`Archive${name}` as `Archive${N}`, {
		middleware,
		input: { id: Schema.String },
		events: [Archived],
		rejects: [RecordMissing, RecordArchived]
	});

	const open = Effect.fn(function* (held: Held | null, rejects: readonly unknown[]) {
		const person = yield* asking;
		if (!held || !isInSight(guarded, person, held.record)) return yield* new RecordMissing();
		if (held.record.archived && rejects.includes(RecordArchived))
			return yield* new RecordArchived({ by: held.archivedBy ?? '' });
		return { ...held, person };
	});

	const signed = (Event: unknown, record: Held['record'], { id, name }: Person) => [
		new (Event as EventClass)({ record, by: { id, name } })
	];

	const next = ({ record }: Held, changed: object) => ({
		...record,
		...changed,
		revision: record.revision + 1
	});

	const checkOpen = (fields: readonly string[], person: Person, values: object) => {
		const field = closedAmong(guarded, fields, person, values);
		return field === undefined ? Effect.void : new FieldClosed({ field });
	};

	const checkSight = (person: Person, record: AnyRecord) =>
		isInSight(guarded, person, record)
			? Effect.void
			: new RecordOutOfSight({ fields: outOfSightBy(guarded, person, record) });

	const create = Effect.fn(function* (held: Held | null, input: AnyRecord) {
		const person = yield* asking;
		const given = Object.fromEntries(editable.map((field) => [field, input[field] ?? null]));
		const record = { ...given, id: input.id, revision: 1, archived: false };
		const filled = editable.filter((field) => given[field] !== null);
		yield* checkOpen(filled, person, record);
		yield* checkSight(person, record);
		if (held) return yield* new RecordExists();
		return signed(Created, record, person);
	});

	const update = Effect.fn(function* (
		held: Held | null,
		input: { readonly revision: number; readonly changes: Readonly<Record<string, unknown>> }
	) {
		const { person, ...found } = yield* open(held, Update.rejects);
		const edited = next(found, input.changes);
		const sent = Object.keys(input.changes);
		yield* checkOpen(sent, person, found.record);
		yield* checkOpen(sent, person, edited);
		const fields = sent.filter((field) => input.changes[field] !== found.record[field]);
		const meanwhile = found.touched.filter(
			({ field, revision }) => revision > input.revision && fields.includes(field)
		);
		if (meanwhile.length > 0)
			return yield* new ChangedMeanwhile({
				record: seenPartOf(guarded, person, found.record) as never,
				changes: meanwhile
			});
		if (fields.length === 0) return [];
		yield* checkSight(person, edited);
		return signed(Updated, edited, person);
	});

	const archive = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, Archive.rejects);
		return signed(Archived, next(found, { archived: true }), person);
	});

	const own = (command: Domain.Command.Any) =>
		Effect.fn(function* (held: Held | null, input: never) {
			const { person, ...found } = yield* open(held, command.rejects);
			const answer = (decide as Readonly<Record<string, (record: never, input: never) => unknown>>)[
				command.tag
			]?.(found.record as never, input);
			const changed = (
				Effect.isEffect(answer) ? yield* answer as Effect.Effect<object> : answer
			) as object;
			if (command.rejects.some((rejection) => Schema.is(rejection)(changed)))
				return yield* Effect.fail(changed);
			return signed(command.events[0], next(found, changed), person);
		});

	const replyTo = (
		held: Held | null,
		[event]: ReadonlyArray<{ readonly _tag: string }>
	): { readonly record: object | null } => {
		if (!held || !event) return { record: null };
		const { record, touched } = held;
		const sent = touched.flatMap(({ field, revision }) =>
			revision === record.revision ? [field] : []
		);
		return {
			record:
				event._tag === Created.tag
					? record
					: Struct.pick(record as Readonly<Record<string, unknown>>, ['id', 'revision', ...sent])
		};
	};

	const evolve = evolveWith(editable);
	const events = commands.flatMap(({ events }) => events);
	const state = Schema.NullOr(
		Schema.Struct({
			record,
			touched: Schema.Array(Touch),
			archivedBy: Schema.NullOr(Schema.String)
		})
	);
	type Commands = readonly [
		Known<typeof Create>,
		Known<typeof Update>,
		Known<typeof Archive>,
		...Cs
	];
	const aggregate = Domain.Aggregate<N, typeof Schema.String, typeof state, Commands>(name, {
		id: Schema.String,
		state,
		initial: null,
		commands: [Create, Update, Archive, ...commands],
		keyOf: ({ id }: { readonly id: string }) => id,
		decide: Object.fromEntries([
			[Create.tag, create],
			[Update.tag, update],
			[Archive.tag, archive],
			...commands.map((command) => [command.tag, own(command)])
		]),
		evolve: Object.fromEntries(
			[Created, Updated, Archived, ...events].map(({ tag }) => [tag, evolve])
		),
		reply: { [Create.tag]: replyTo, [Update.tag]: replyTo }
	} as never);
	return Object.assign(aggregate, {
		schema: record,
		sees,
		access,
		writes: right,
		editable,
		Created,
		Updated,
		Archived,
		Create,
		Update,
		Archive
	});
};

export const aggregateWith =
	<Session extends Right, Person extends Actor>(setup: Setup<Session, Person>) =>
	<
		const N extends string,
		S extends RecordSchema,
		W extends Right,
		const Cs extends readonly OwnCommand[] = readonly []
	>(
		name: N,
		options: Options<S, W, Person, Cs>
	) =>
		buildAggregate(setup, name, options);
