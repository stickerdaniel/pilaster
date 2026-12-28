import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import { memoize } from 'effect/Function';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	changedList,
	checkCarries,
	checksOf,
	hasDefault,
	holdsReferences,
	inputNamesOf,
	idsIn,
	inputValuesOf,
	isListChange,
	limitOf,
	mergedInto,
	MOST_REFERENCES,
	pathsOf,
	type Command,
	refuse,
	relationsIn,
	repeatedIn,
	spread,
	strayReferenceIn,
	strayTextIn,
	takesUnread,
	wholeListIn,
	type Mistake,
	type RecordSchema,
	type Right,
	type Rule
} from '#repo/core/internal';
import {
	changesOf,
	type Changed,
	type Changes,
	initialsOf,
	inputsOf,
	isSnapshotOf,
	type PartOf,
	recordOf,
	snapshotOf,
	type Actor,
	type Flat,
	type Kept,
	type Recorded
} from './flat.ts';
import { fitOf, unfitMistake } from './fit.ts';
import { guardOf } from './guard.ts';
import { chosenFrom, mayOpenWith } from './origin.ts';
import { checkChosen, isAmong, shownTo, type Chosen, type Holds } from './references.ts';
import {
	changedMeanwhileOf,
	FieldClosed,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused,
	Touch,
	type ChangedMeanwhile
} from './refusals.ts';
import { isInSight, outOfSightBy, seenPartOf, type AnyRecord } from './sight.ts';
import { onlyThese, StrictCommand } from './strict.ts';

export interface Setup<Session extends Right, Person extends Actor> {
	readonly session: Session;
	readonly person: Context.Key<unknown, Person>;
	readonly holds: (person: Person) => (right: Right) => boolean;
}

type OwnCommand = Domain.Command.Any & { readonly Type: { readonly id: string } };

type Answer<S extends RecordSchema, C extends OwnCommand> =
	Omit<Changed<PartOf<Recorded<S>>, Changes<S>>, 'id' | 'revision'> | C['rejects'][number]['Type'];

type DecideOne<S extends RecordSchema, C extends OwnCommand> = (
	record: Recorded<S>['Type'],
	command: C['Type']
) =>
	| Answer<S, C>
	| Effect.Effect<Answer<S, C>, C['rejects'][number]['Type'], Domain.Command.ContextOf<C>>;

type Decide<S extends RecordSchema, Cs extends readonly OwnCommand[]> = {
	readonly [Tag in Cs[number]['tag']]: DecideOne<S, Extract<Cs[number], { readonly tag: Tag }>>;
};

const PARTS = ['Create', 'Update', 'Archive'] as const;
const PASTS = ['Created', 'Updated', 'Archived'] as const;

const takenMistake = <Tag extends string>(tag: Tag) =>
	`The aggregate makes ${tag} itself, so give yours another name` as const;
const eventMistake = <Tag extends string>(tag: Tag) =>
	`${tag} needs one event, made with snapshotOf and the schema of the aggregate` as const;
const replyMistake = <Tag extends string>(tag: Tag) =>
	`${tag} has a reply, and the aggregate gives none for an own command. Leave the reply out` as const;
const missingMistake = <Tag extends string>(tag: Tag) =>
	`${tag} needs the rejection RecordMissing for a record that the person may not see` as const;
const rightMistake = <Tag extends string>(tag: Tag) =>
	`${tag} carries no right besides the session, so everybody who is signed in could send it. Add the right to its middleware` as const;
const decideMistake = <Tag extends string>(tag: Tag) => `${tag} needs its rule in decide` as const;
const closedMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which has an access rule, so it needs the rejection FieldClosed for a person who may not set it`;
const chosenMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which refers to another record, so it needs the rejection ReferenceRefused for one that the person may not choose`;
const unreadMistake = (tag: string, field: string) =>
	`${tag} may take ${field} in a place where nobody asks its access rule. Take each field of the record as an input of its own or in a plain Schema.Struct, and give other inputs other names`;
const twiceMistake = (tag: string, field: string) =>
	`${tag} takes ${field} twice, and it has an access rule. Take it once, and give the other input another name`;
const strayMistake = (tag: string, input: string) =>
	`${tag} takes a reference inside ${input}, where nobody checks it. Take it as an input of its own or in a plain Schema.Struct`;
const textMistake = (tag: string, field: string) =>
	`${tag} takes ${field} without its languages, so nobody can say which text a person changes. Make the input with Admin.changesOf, or give it another name`;
const wholeMistake = (tag: string, field: string) =>
	`${tag} takes ${field} as a whole list, so a save would drop each record that the person may not see. Make the input with Admin.changesOf, or give it another name`;
const longMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, a list of references, so it needs the rejection RecordUnfit for a list that is too long`;
const repeatedMistake = (tag: string, field: string) =>
	`${tag} takes ${field} twice, and only one of the two is checked. Give one of them another name, with refersTo for its record`;
const ruleMistake = <F extends string>(field: F) =>
	`Nobody asks an access rule for ${field}. A rule belongs to a field of the schema, except the id` as const;

interface Snapped<S extends RecordSchema> {
	readonly record: Recorded<S>['Type'];
	readonly by: Actor;
}

type IsSnapshot<S extends RecordSchema, Event> = [
	Exclude<keyof Event, '_tag' | keyof Snapped<S>>
] extends [never]
	? Event extends Snapped<S>
		? true
		: false
	: false;

interface Missing {
	readonly _tag: 'RecordMissing';
}

type Fits<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	C extends OwnCommand
> = C['tag'] extends `${(typeof PARTS)[number]}${N}`
	? Mistake<ReturnType<typeof takenMistake<C['tag']>>>
	: C['events'] extends readonly [infer E extends Domain.Event.Any]
		? E['tag'] extends `${N}${(typeof PASTS)[number]}`
			? Mistake<ReturnType<typeof takenMistake<E['tag']>>>
			: IsSnapshot<S, E['Type']> extends true
				? [Extract<C['rejects'][number]['Type'], Missing>] extends [never]
					? Mistake<ReturnType<typeof missingMistake<C['tag']>>>
					: [C['reply']] extends [undefined]
						? [Exclude<C['middleware'][number], Session>] extends [never]
							? [W] extends [Session]
								? unknown
								: Mistake<ReturnType<typeof rightMistake<C['tag']>>>
							: unknown
						: Mistake<ReturnType<typeof replyMistake<C['tag']>>>
				: Mistake<ReturnType<typeof eventMistake<C['tag']>>>
		: Mistake<ReturnType<typeof eventMistake<C['tag']>>>;

type EachFits<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Cs extends readonly OwnCommand[]
> = { readonly [I in keyof Cs]: Fits<N, S, Session, W, Cs[I]> };

export interface Options<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person,
	Cs extends readonly OwnCommand[]
> {
	readonly schema: S & Flat<S>;
	readonly right: W;
	readonly sees?: (person: Person) => Domain.Filter<S['Type'] & Schema.Struct.Type<Kept>>;
	readonly access?: {
		readonly [F in Exclude<keyof S['fields'], 'id'>]?: Rule<Person, Recorded<S>['Type']>;
	};
	readonly commands?: Cs & EachFits<N, S, Session, W, Cs>;
	readonly decide?: Decide<S, Cs>;
}

type WithDecide<S extends RecordSchema, Cs extends readonly OwnCommand[]> = Cs extends readonly []
	? unknown
	: { readonly decide: Decide<S, Cs> };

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

type DecisionsOf<N extends string, Cs extends readonly unknown[]> = {
	readonly [I in keyof Cs]: DecisionClass<
		Known<Cs[I]>,
		{ readonly record: Domain.Aggregate.Any & { readonly aggregateName: N } }
	>;
};

interface Read {
	readonly id: string;
	readonly state: unknown;
	readonly record: (event: unknown) => unknown;
}

type Values = Readonly<Record<string, unknown>>;

interface Choices {
	readonly check: (
		person: Actor,
		fields: readonly string[],
		stored?: AnyRecord
	) => Effect.Effect<void, ReferenceRefused | RecordUnfit>;
	readonly settled: (person: Actor, stored: Values, sent: object) => Values;
}

type Decider = (
	held: never,
	input: never,
	choices: Choices
) => Effect.Effect<readonly unknown[], unknown, unknown>;

type EventClass = new (snapshot: Snapshot) => object;

const addedIn = (value: unknown): readonly string[] => {
	if (typeof value === 'string') return [value];
	return [...new Set(isListChange(value) ? value.added : idsIn(value))];
};

const readFor = (value: unknown) => {
	const removed = isListChange(value) ? value.removed : [];
	return [...new Set([...addedIn(value), ...removed])]
		.filter((id) => id !== '')
		.slice(0, 2 * MOST_REFERENCES);
};

const changedPaths = (fields: Schema.Struct.Fields, before: AnyRecord, after: AnyRecord) => {
	const [former, latter] = [before, after].map((record) => spread(fields, record));
	return Object.entries(fields)
		.flatMap(([field, schema]) => pathsOf(field, schema))
		.filter((path) => !Equal.equals(former?.[path], latter?.[path]));
};

const tooLong = (field: string, most: number) =>
	new RecordUnfit({
		problems: [
			{
				fields: [field],
				text: `This list holds at most ${most}, with those that you may not see.`
			}
		]
	});

const evolveWith =
	(fields: Schema.Struct.Fields) =>
	(held: Held | null, { record, by }: Snapshot): Held => {
		const touched = held ? changedPaths(fields, held.record, record) : [];
		return {
			record,
			touched: [
				...(held?.touched ?? []).filter(({ field }) => !touched.includes(field)),
				...touched.map((field) => ({ field, by: by.name, revision: record.revision }))
			],
			archivedBy: record.archived ? (held?.archivedBy ?? by.name) : null
		};
	};

const checkOwn = (
	command: OwnCommand & Command,
	name: string,
	{
		schema,
		right,
		access = {},
		decide = {}
	}: {
		readonly schema: RecordSchema;
		readonly right: Right;
		readonly access?: object;
		readonly decide?: object;
	},
	session: Right
) => {
	const { tag, events, rejects, reply, middleware } = command;
	const [event, ...others] = events as ReadonlyArray<
		Domain.Event.Any & { readonly fields: Schema.Struct.Fields }
	>;
	if (PARTS.some((part) => tag === `${part}${name}`)) refuse(takenMistake(tag));
	if (!('id' in command.fields)) refuse(`${tag} needs the input id`);
	if (!event || others.length > 0) return refuse(eventMistake(tag));
	if (PASTS.some((past) => event.tag === `${name}${past}`)) refuse(takenMistake(event.tag));
	if (!isSnapshotOf(schema, event.fields)) refuse(eventMistake(tag));
	if (!rejects.includes(RecordMissing)) refuse(missingMistake(tag));
	if (checksOf(schema).filters.length > 0 && !rejects.includes(RecordUnfit))
		refuse(unfitMistake(tag));
	const unread = Object.keys(access).find((field) => takesUnread(command, field));
	if (unread !== undefined) refuse(unreadMistake(tag, unread));
	const taken = inputNamesOf(command).filter((field) => field in access);
	const twice = repeatedIn(taken);
	if (twice) refuse(twiceMistake(tag, twice));
	const [ruled] = taken;
	if (ruled !== undefined && !rejects.includes(FieldClosed)) refuse(closedMistake(tag, ruled));
	const text = strayTextIn(command, schema);
	if (text !== undefined) refuse(textMistake(tag, text));
	const whole = wholeListIn(command, schema);
	if (whole !== undefined) refuse(wholeMistake(tag, whole));
	const stray = strayReferenceIn(command, schema);
	if (stray !== undefined) refuse(strayMistake(tag, stray));
	const relations = relationsIn(command, schema);
	const repeated = repeatedIn(relations.map(({ field }) => field));
	if (repeated) refuse(repeatedMistake(tag, repeated));
	const [chosen] = relations;
	if (chosen && !rejects.includes(ReferenceRefused)) refuse(chosenMistake(tag, chosen.field));
	const list = relations.find(({ isList }) => isList);
	if (list && !rejects.includes(RecordUnfit)) refuse(longMistake(tag, list.field));
	if (reply) refuse(replyMistake(tag));
	checkCarries(command, session);
	if (right !== session && middleware.every((each) => each === session)) refuse(rightMistake(tag));
	if (typeof (decide as Readonly<Record<string, unknown>>)[tag] !== 'function')
		refuse(decideMistake(tag));
};

const buildAggregate = <
	const N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person extends Actor,
	const Cs extends readonly OwnCommand[]
>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	name: N,
	options: Options<N, S, Session, W, Person, Cs>
) => {
	const { right, sees, access, commands = [], decide = {} } = options;
	const asking = asker as Context.Key<never, Person>;
	const schema: S = options.schema;
	const record = recordOf<S>(options.schema);
	const snapshot = snapshotOf<S>(options.schema);
	const middleware = [...new Set<Right>([session, right])] as unknown as readonly [Session, W];
	const checks = checksOf(schema);
	const changes = changesOf(schema);
	const editable = Object.keys(changes);
	const edits = Struct.pick(schema.fields, editable);
	const reply = {
		record: Schema.NullOr(Schema.Struct({ id: Schema.String, revision: Schema.Int }))
	};
	const guarded = { schema: record, sees, access } as never;
	const guard = guardOf({ schema, access } as never);
	for (const command of commands as readonly unknown[])
		checkOwn(command as OwnCommand & Command, name, options, session);
	const ruled = Object.keys(access ?? {}).find((field) => !editable.includes(field));
	if (ruled !== undefined) refuse(ruleMistake(ruled));
	const withDefault = editable.filter((field) => hasDefault(schema.fields[field] ?? Schema.Never));
	const lists = editable.filter((field) => holdsReferences(schema.fields[field] ?? Schema.Never));
	const readId = Schema.decodeUnknownResult(Schema.toType(schema.fields['id'] ?? Schema.String));

	const ChangedMeanwhile: ChangedMeanwhile<S> = changedMeanwhileOf(record);
	const Created = Domain.Event(`${name}Created` as `${N}Created`, snapshot);
	const Updated = Domain.Event(`${name}Updated` as `${N}Updated`, snapshot);
	const Archived = Domain.Event(`${name}Archived` as `${N}Archived`, snapshot);

	const Create = StrictCommand(`Create${name}` as `Create${N}`, {
		middleware,
		input: { id: Schema.String, ...inputsOf(schema) },
		events: [Created],
		rejects: [
			RecordIdRefused,
			RecordExists,
			FieldClosed,
			RecordOutOfSight,
			ReferenceRefused,
			RecordUnfit
		],
		reply
	});
	const Update = StrictCommand(`Update${name}` as `Update${N}`, {
		middleware,
		input: {
			id: Schema.String,
			revision: Schema.Int,
			changes: onlyThese(changes)
		},
		events: [Updated],
		rejects: [
			RecordMissing,
			RecordArchived,
			ChangedMeanwhile,
			FieldClosed,
			RecordOutOfSight,
			ReferenceRefused,
			RecordUnfit
		],
		reply
	});
	const Archive = StrictCommand(`Archive${name}` as `Archive${N}`, {
		middleware,
		input: { id: Schema.String },
		events: [Archived],
		rejects: [RecordMissing, RecordArchived]
	});

	const mayOpen = mayOpenWith(holds as Holds, record);

	const open = Effect.fn(function* (held: Held | null, rejects: readonly unknown[]) {
		const person = yield* asking;
		if (!held || !isInSight(guarded, person, held.record)) return yield* new RecordMissing();
		if (held.record.archived && rejects.includes(RecordArchived))
			return yield* new RecordArchived({ by: (mayOpen(person) && held.archivedBy) || '' });
		return { ...held, person };
	});

	const signed = (Event: unknown, record: Held['record'], { id, name }: Person) => [
		new (Event as EventClass)({ record, by: { id, name } })
	];

	const next = ({ record }: Held, changed: object) => ({
		...record,
		...mergedInto(schema.fields, record, changed),
		revision: record.revision + 1
	});

	const checkSight = (person: Person, record: AnyRecord) =>
		isInSight(guarded, person, record)
			? Effect.void
			: new RecordOutOfSight({ fields: outOfSightBy(guarded, person, record) });

	const checkLength = (record: Values) => {
		const [long] = lists.flatMap((field) => {
			const most = limitOf(schema.fields[field] ?? Schema.Never) ?? MOST_REFERENCES;
			return idsIn(record[field]).length > most ? [tooLong(field, most)] : [];
		});
		return long ?? Effect.void;
	};

	const checkFit = fitOf(
		guarded,
		checks,
		(person, stored) => stored === null || mayOpen(person as Person)
	);

	const refusalOf = (id: string) => {
		if (id === '') return 'Expected a text that is not empty';
		const read = readId(id);
		return Result.isFailure(read) ? read.failure.message : undefined;
	};

	const create = Effect.fn(function* (held: Held | null, input: AnyRecord, choices: Choices) {
		const refused = refusalOf(input.id);
		if (refused !== undefined) return yield* new RecordIdRefused({ reason: refused });
		const person = yield* asking;
		const untouched = initialsOf(schema);
		const sent = editable.filter((field) => input[field] !== undefined);
		const given = {
			...untouched,
			...choices.settled(person, untouched, Struct.pick(input, sent))
		};
		const record = { ...given, id: input.id, revision: 1, archived: false };
		const filled = sent.filter(
			(field) => withDefault.includes(field) || !Equal.equals(given[field], untouched[field])
		);
		yield* guard.creates(person, given, filled);
		yield* checkSight(person, record);
		yield* choices.check(
			person,
			sent.filter((field) => filled.includes(field) || guard.opens(person, given, field))
		);
		yield* checkLength(record);
		yield* checkFit(person, record);
		if (held) return yield* new RecordExists();
		return signed(Created, record, person);
	});

	const update = Effect.fn(function* (
		held: Held | null,
		input: { readonly revision: number; readonly changes: Readonly<Record<string, unknown>> },
		choices: Choices
	) {
		const { person, ...found } = yield* open(held, Update.rejects);
		const edited = next(found, choices.settled(person, found.record, input.changes));
		const sent = Object.keys(input.changes);
		yield* guard.changes(person, found.record, edited, sent);
		yield* choices.check(
			person,
			sent.filter((field) => lists.includes(field)),
			found.record
		);
		const fields = changedPaths(Struct.pick(edits, sent), found.record, edited);
		const meanwhile = found.touched.filter(
			({ field, revision }) => revision > input.revision && fields.includes(field)
		);
		if (meanwhile.length > 0)
			return yield* new ChangedMeanwhile(
				mayOpen(person)
					? {
							record: Struct.omit(seenPartOf(guarded, person, found.record), lists) as never,
							changes: meanwhile
						}
					: { record: {}, changes: meanwhile.map(({ field }) => ({ field })) }
			);
		if (fields.length === 0) return [];
		yield* checkSight(person, edited);
		yield* choices.check(
			person,
			fields.filter((field) => !lists.includes(field))
		);
		yield* checkLength(edited);
		yield* checkFit(person, edited, found.record, input.changes);
		return signed(Updated, edited, person);
	});

	const archive = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, Archive.rejects);
		return signed(Archived, next(found, { archived: true }), person);
	});

	const own = (command: Domain.Command.Any) =>
		Effect.fn(function* (held: Held | null, input: never, choices: Choices) {
			const { person, ...found } = yield* open(held, command.rejects);
			const sent = Object.fromEntries(inputValuesOf(command as unknown as Command, input));
			yield* guard.sets(person, found.record, choices.settled(person, found.record, sent));
			yield* choices.check(
				person,
				Object.keys(sent).filter((field) => sent[field] !== found.record[field]),
				found.record
			);
			const answer = (decide as Readonly<Record<string, (record: never, input: never) => unknown>>)[
				command.tag
			]?.(found.record as never, input);
			const changed = (
				Effect.isEffect(answer) ? yield* answer as Effect.Effect<object> : answer
			) as object;
			if (command.rejects.some((rejection) => Schema.is(rejection)(changed)))
				return yield* Effect.fail(changed);
			const edited = next(found, choices.settled(person, found.record, changed));
			if (command.rejects.includes(RecordUnfit as never)) yield* checkLength(edited);
			yield* checkFit(person, edited, found.record, sent);
			return signed(command.events[0], edited, person);
		});

	const replyTo = (
		held: Held | null,
		events: readonly unknown[]
	): { readonly record: object | null } => ({
		record: held && events.length > 0 ? Struct.pick(held.record, ['id', 'revision']) : null
	});

	const evolve = evolveWith(edits);
	const events = commands.flatMap(({ events }) => events);
	const state = Schema.NullOr(
		Schema.Struct({
			record,
			touched: Schema.Array(Touch),
			archivedBy: Schema.NullOr(Schema.String)
		})
	);
	type Commands = readonly [typeof Create, typeof Update, typeof Archive, ...Cs];
	type Events = readonly [
		typeof Created,
		typeof Updated,
		typeof Archived,
		...ReadonlyArray<Cs[number]['events'][number]>
	];
	const recorded = [Created, Updated, Archived, ...events];
	const aggregate = Domain.Aggregate<N, typeof Schema.String, typeof state, readonly [], Events>(
		name,
		{
			id: Schema.String,
			state,
			initial: null,
			events: recorded,
			evolve: Object.fromEntries(recorded.map(({ tag }) => [tag, evolve]))
		} as never
	);

	const decisionOn = (self: Domain.Aggregate.Any, command: Domain.Command.Any, decider: Decider) =>
		Domain.Decision(command, () => {
			const asked = command as unknown as Command;
			const relations = relationsIn(asked, schema).map(({ field, relation }) => ({
				field,
				name: `${field} chosen`,
				target: chosenFrom(relation(), `The input ${field} of ${command.tag}`)
			}));
			const choicesIn = (
				input: object,
				reads: Readonly<Record<string, readonly Read[]>>
			): Choices => {
				const values = new Map(inputValuesOf(asked, input));
				const chosen = (field: string) => relations.filter((each) => each.field === field);
				const stateOf = (name: string, id: string) =>
					reads[name]?.find((read) => read.id === id)?.state ?? null;
				return {
					check: (person, fields, stored) => {
						const among = fields.flatMap(chosen);
						const long = among.find(
							({ field }) => addedIn(values.get(field)).length > MOST_REFERENCES
						);
						if (long) return tooLong(long.field, MOST_REFERENCES);
						return checkChosen(
							holds as Holds,
							person,
							among.flatMap(({ field, name, target }): readonly Chosen[] =>
								addedIn(values.get(field)).map((id) => ({
									field,
									target,
									id,
									state: stateOf(name, id),
									isHeld: lists.includes(field) && idsIn(stored?.[field]).includes(id)
								}))
							)
						);
					},
					settled: (person, stored, sent) => {
						const isKept = (field: string, id: string) =>
							chosen(field).some(
								({ name, target }) =>
									reads[name]?.some((read) => read.id === id) &&
									!isAmong(shownTo(holds as Holds, person, target), target, stateOf(name, id))
							);
						const wholeOf = (field: string, value: unknown) => {
							if (Array.isArray(value) && lists.includes(field)) return [...new Set(value)];
							if (!isListChange(value)) return value;
							const removed = value.removed.filter((id) => !isKept(field, id));
							return changedList(stored[field], { ...value, removed });
						};
						return Object.fromEntries(
							Object.entries(sent).map(([field, value]) => [field, wholeOf(field, value)])
						);
					}
				};
			};
			return {
				reads: {
					record: self,
					...Object.fromEntries(
						relations.map(({ name, target }) => [name, target.origin.aggregate])
					)
				},
				keyOf: (input: { readonly id: string }) => {
					const values = new Map(inputValuesOf(asked, input));
					return {
						record: input.id,
						...Object.fromEntries(
							relations.map(({ field, name }) => [name, readFor(values.get(field))])
						)
					};
				},
				decide: ({ record, ...reads }: { readonly record: Read }, input: object) =>
					Effect.map(
						decider(record.state as never, input as never, choicesIn(input, reads)),
						(events) => events.map(record.record)
					),
				...(command.reply && {
					reply: ({ record }: { readonly record: Held | null }, events: never) =>
						replyTo(record, events)
				})
			} as never;
		});

	const decisionsOn = memoize((self: Domain.Aggregate.Any) => [
		decisionOn(self, Create as unknown as Domain.Command.Any, create),
		decisionOn(self, Update, update),
		decisionOn(self, Archive, archive),
		...commands.map((command) => decisionOn(self, command, own(command)))
	]);

	const made = Object.assign(aggregate, {
		schema: record,
		sees,
		access,
		checks,
		writes: right,
		editable,
		Created,
		Updated,
		Archived,
		Create,
		Update,
		Archive
	});
	return Object.defineProperty(made, 'decisions', {
		get(this: Domain.Aggregate.Any) {
			return decisionsOn(this);
		}
	}) as typeof made & { readonly decisions: DecisionsOf<N, Commands> };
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
		options: Options<N, S, Session, W, Person, Cs> & WithDecide<S, Cs>
	) =>
		buildAggregate(setup, name, options);
