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
	checkCarries,
	checksOf,
	differencesIn,
	hasDefault,
	holdsReferences,
	inputNamesOf,
	idsIn,
	inputValuesOf,
	isListChange,
	limitOf,
	mergedInto,
	MOST_PARTS,
	MOST_REFERENCES,
	ownerOf,
	partsHeldIn,
	partsIn,
	partsTakenIn,
	type Command,
	referredIn,
	refuse,
	refuseUnknown,
	relationsIn,
	remembered,
	repeatedIn,
	strayReferenceIn,
	strayTextIn,
	takesUnread,
	touchedMeanwhile,
	type Mistake,
	type RecordSchema,
	type Relation,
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
	stampedOf,
	type Actor,
	type Flat,
	type Kept,
	type Recorded
} from './flat.ts';
import { fitOf, unfitMistake } from './fit.ts';
import { guardOf } from './guard.ts';
import { chosenFrom, mayOpenWith } from './origin.ts';
import { checkChosen, checkWhole, type Chosen, type Holds } from './references.ts';
import {
	changedMeanwhileOf,
	FieldClosed,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused,
	Touch,
	type ChangedMeanwhile
} from './refusals.ts';
import { isInSight, outOfSightBy, seenPartOf, withheldFrom, type AnyRecord } from './sight.ts';
import { needsStanding, standingFor, standingNow, Standings, type Lost } from './standing.ts';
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
type PartOfName<Restores> = (typeof PARTS)[number] | (Restores extends false ? never : 'Restore');
type PastOfName<Restores> = (typeof PASTS)[number] | (Restores extends false ? never : 'Restored');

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
const longMistake = (tag: string, field: string, held: string) =>
	`${tag} takes ${field}, a list of ${held}, so it needs the rejection RecordUnfit for a list that is too long`;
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
	C extends OwnCommand,
	Restores extends boolean
> = C['tag'] extends `${PartOfName<Restores>}${N}`
	? Mistake<ReturnType<typeof takenMistake<C['tag']>>>
	: C['events'] extends readonly [infer E extends Domain.Event.Any]
		? E['tag'] extends `${N}${PastOfName<Restores>}`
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
	Cs extends readonly OwnCommand[],
	Restores extends boolean
> = { readonly [I in keyof Cs]: Fits<N, S, Session, W, Cs[I], Restores> };

export interface Options<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person,
	Cs extends readonly OwnCommand[],
	Restores extends boolean
> {
	readonly schema: S & Flat<S>;
	readonly right: W;
	readonly restores?: Restores;
	readonly sees?: (person: Person) => Domain.Filter<S['Type'] & Schema.Struct.Type<Kept>>;
	readonly access?: {
		readonly [F in Exclude<keyof S['fields'], 'id'>]?: Rule<Person, Recorded<S>['Type']>;
	};
	readonly commands?: Cs & EachFits<N, S, Session, W, Cs, Restores>;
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

type DecisionFor<N extends string, C> = DecisionClass<
	Known<C>,
	{ readonly record: Domain.Aggregate.Any & { readonly aggregateName: N } }
>;

type DecisionsOf<N extends string, Cs extends readonly unknown[]> = {
	readonly [I in keyof Cs]: DecisionFor<N, Cs[I]>;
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

const removedIn = (value: unknown) => (isListChange(value) ? value.removed : []);

const namedIn = (value: unknown) => [...new Set([...addedIn(value), ...removedIn(value)])];

const readFor = (relation: Relation, value: unknown) =>
	relation.inner === undefined
		? namedIn(value)
				.filter((id) => id !== '')
				.slice(0, 2 * MOST_REFERENCES)
		: [...new Set(referredIn(relation, value).map(({ id }) => id))].slice(0, 2 * MOST_PARTS);

const tooLong = (field: string, text: string) =>
	new RecordUnfit({ problems: [{ fields: [field], text }] });

const tooManyReferences = (field: string, most: number) =>
	tooLong(field, `This list holds at most ${most}, with those that you may not see.`);

const evolveWith =
	(fields: Schema.Struct.Fields) =>
	(held: Held | null, { record, by }: Snapshot): Held => {
		const touched = new Set(
			held ? differencesIn(fields, held.record, record).map(({ path }) => path) : []
		);
		return {
			record,
			touched: remembered(fields, record, [
				...(held?.touched ?? []).filter(({ field }) => !touched.has(field)),
				...[...touched].map((field) => ({ field, by: by.name, revision: record.revision }))
			]),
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
		decide = {},
		restores = true
	}: {
		readonly schema: RecordSchema;
		readonly right: Right;
		readonly access?: object;
		readonly decide?: object;
		readonly restores?: boolean;
	},
	session: Right
) => {
	const { tag, events, rejects, reply, middleware } = command;
	const [event, ...others] = events as ReadonlyArray<
		Domain.Event.Any & { readonly fields: Schema.Struct.Fields }
	>;
	const [parts, pasts] = restores
		? [
				[...PARTS, 'Restore'],
				[...PASTS, 'Restored']
			]
		: [PARTS, PASTS];
	if (parts.some((part) => tag === `${part}${name}`)) refuse(takenMistake(tag));
	if (!('id' in command.fields)) refuse(`${tag} needs the input id`);
	if (!event || others.length > 0) return refuse(eventMistake(tag));
	if (pasts.some((past) => event.tag === `${name}${past}`)) refuse(takenMistake(event.tag));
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
	checkWhole(command, schema);
	const stray = strayReferenceIn(command, schema);
	if (stray !== undefined) refuse(strayMistake(tag, stray));
	const relations = relationsIn(command, schema);
	const repeated = repeatedIn(relations.map(({ field }) => field));
	if (repeated) refuse(repeatedMistake(tag, repeated));
	const [chosen] = relations;
	if (chosen && !rejects.includes(ReferenceRefused)) refuse(chosenMistake(tag, chosen.field));
	const list = relations.find(({ isList }) => isList)?.field;
	const held = partsTakenIn(command);
	const long = list ?? held;
	if (long !== undefined && !rejects.includes(RecordUnfit))
		refuse(longMistake(tag, long, list === undefined ? 'parts' : 'references'));
	if (reply) refuse(replyMistake(tag));
	checkCarries(command, session);
	if (right !== session && middleware.every((each) => each === session)) refuse(rightMistake(tag));
	if (typeof (decide as Readonly<Record<string, unknown>>)[tag] !== 'function')
		refuse(decideMistake(tag));
};

const OPTIONS: Record<
	| keyof Options<string, RecordSchema, Right, Right, never, readonly OwnCommand[], boolean>
	| 'decide',
	true
> = {
	schema: true,
	right: true,
	restores: true,
	sees: true,
	access: true,
	commands: true,
	decide: true
};

const buildAggregate = <
	const N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person extends Actor,
	const Cs extends readonly OwnCommand[],
	const Restores extends boolean
>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	name: N,
	options: Options<N, S, Session, W, Person, Cs, Restores>
) => {
	refuseUnknown(name, options, OPTIONS);
	const { right, sees, access, commands = [], decide = {}, restores = true } = options;
	const asking = asker as Context.Key<never, Person>;
	const schema: S = options.schema;
	const record = recordOf<S>(options.schema);
	const shown = stampedOf<S>(record);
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
	const parted = editable.flatMap((field) => {
		const parts = partsIn(schema.fields[field]);
		return parts ? [{ field, most: parts.most }] : [];
	});
	const readId = Schema.decodeUnknownResult(Schema.toType(schema.fields['id'] ?? Schema.String));

	const ChangedMeanwhile: ChangedMeanwhile<S> = changedMeanwhileOf(record);
	const Created = Domain.Event(`${name}Created` as `${N}Created`, snapshot);
	const Updated = Domain.Event(`${name}Updated` as `${N}Updated`, snapshot);
	const Archived = Domain.Event(`${name}Archived` as `${N}Archived`, snapshot);
	const Restored = Domain.Event(`${name}Restored` as `${N}Restored`, snapshot);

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
	const standing = standingFor({
		aggregate: () => aggregate as unknown as Domain.Aggregate.Any,
		schema,
		holds: holds as Holds
	});
	const Restore = needsStanding(
		StrictCommand(`Restore${name}` as `Restore${N}`, {
			middleware: [...middleware, Standings] as const,
			input: { id: Schema.String },
			events: [Restored],
			rejects: [RecordMissing, RecordNotArchived, ReferenceRefused, RecordUnfit]
		}),
		standing
	);

	const mayOpen = mayOpenWith(holds as Holds, shown);

	const open = Effect.fn(function* (held: Held | null, rejects: readonly unknown[]) {
		const person = yield* asking;
		if (!held || !isInSight(guarded, person, held.record)) return yield* new RecordMissing();
		if (held.record.archived && rejects.includes(RecordArchived))
			return yield* new RecordArchived({ by: (mayOpen(person) && held.archivedBy) || '' });
		if (!held.record.archived && rejects.includes(RecordNotArchived))
			return yield* new RecordNotArchived();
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

	const isList = (field: string) => lists.includes(field);

	const settled = (stored: Values, sent: object): Values =>
		Object.fromEntries(
			Object.entries(mergedInto(schema.fields, stored, sent)).map(([field, value]) => [
				field,
				isList(field) && Array.isArray(value) ? [...new Set(value)] : value
			])
		);

	const checkLength = (record: Values, stored: Values = {}) => {
		const [long] = lists.flatMap((field) => {
			const most = limitOf(schema.fields[field] ?? Schema.Never) ?? MOST_REFERENCES;
			const { length } = idsIn(record[field]);
			const hasGrown = length > idsIn(stored[field]).length;
			return hasGrown && length > most ? [tooManyReferences(field, most)] : [];
		});
		const [many] = parted.flatMap(({ field, most }) => {
			const { length } = partsHeldIn(record[field]);
			const hasGrown = length > partsHeldIn(stored[field]).length;
			return hasGrown && length > most
				? [tooLong(field, `This list holds at most ${most} ${most === 1 ? 'entry' : 'entries'}.`)]
				: [];
		});
		return long ?? many ?? Effect.void;
	};

	const checkFit = fitOf(
		guarded,
		checks,
		(person, stored) => stored === null || mayOpen(person as Person)
	);
	const checkStored = fitOf(guarded, checks, mayOpen);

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
			...settled(untouched, Struct.pick(input, sent))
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

	const checkLists = (person: Person, stored: AnyRecord, sent: Values, choices: Choices) => {
		const named = lists.filter((field) => namedIn(sent[field]).length > 0);
		return Effect.andThen(
			guard.changes(person, stored, stored, named),
			choices.check(person, named, stored)
		);
	};

	const update = Effect.fn(function* (
		held: Held | null,
		input: { readonly revision: number; readonly changes: Readonly<Record<string, unknown>> },
		choices: Choices
	) {
		const { person, ...found } = yield* open(held, Update.rejects);
		const sent = Object.keys(input.changes);
		yield* checkLists(person, found.record, input.changes, choices);
		const edited = next(found, settled(found.record, input.changes));
		yield* guard.changes(person, found.record, edited, sent);
		const compared = Struct.pick(edits, sent);
		const meanwhile = touchedMeanwhile(compared, {
			stored: found.record,
			edited,
			changes: input.changes,
			touched: found.touched,
			since: input.revision
		});
		if (meanwhile.length > 0)
			return yield* new ChangedMeanwhile(
				mayOpen(person)
					? {
							record: Struct.omit(seenPartOf(guarded, person, found.record), lists) as never,
							changes: meanwhile
						}
					: { record: {}, changes: meanwhile.map(({ field }) => ({ field })) }
			);
		const fields = new Set(
			differencesIn(compared, found.record, edited).map(({ path }) => ownerOf(compared, path))
		);
		if (fields.size === 0) return [];
		yield* checkSight(person, edited);
		yield* choices.check(
			person,
			[...fields].filter((field) => !isList(field)),
			found.record
		);
		yield* checkLength(edited, found.record);
		yield* checkFit(person, edited, found.record, input.changes);
		return signed(Updated, edited, person);
	});

	const archive = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, Archive.rejects);
		return signed(Archived, next(found, { archived: true }), person);
	});

	const checkLost = (person: Person, record: AnyRecord, lost: readonly Lost[]) => {
		if (lost.length === 0) return Effect.void;
		const withheld = mayOpen(person)
			? withheldFrom(guarded, person, record)
			: Object.keys(schema.fields);
		return new ReferenceRefused({
			chosen: lost.map(({ field, id, isGone, isSeen }) => {
				const isKnown = !withheld.includes(ownerOf(schema.fields, field));
				return {
					field: isKnown ? field : '',
					id: isKnown && isSeen ? id : '',
					...(isGone && { isGone })
				};
			})
		});
	};

	const restore = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, Restore.rejects);
		const lost = yield* standingNow(Restore.tag, found.record.revision);
		yield* checkLost(person, found.record, lost);
		const restored = next(found, { archived: false });
		yield* checkStored(person, restored);
		return signed(Restored, restored, person);
	});

	const own = (command: Domain.Command.Any) =>
		Effect.fn(function* (held: Held | null, input: never, choices: Choices) {
			const { person, ...found } = yield* open(held, command.rejects);
			const sent = Object.fromEntries(inputValuesOf(command as unknown as Command, input));
			const fields = Object.keys(sent).filter((field) => sent[field] !== found.record[field]);
			yield* checkLists(person, found.record, Struct.pick(sent, fields), choices);
			yield* guard.sets(person, found.record, settled(found.record, sent));
			yield* choices.check(
				person,
				fields.filter((field) => !isList(field)),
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
			const edited = next(found, settled(found.record, changed));
			if (command.rejects.includes(RecordUnfit as never)) yield* checkLength(edited, found.record);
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
	type Back<Part> = Restores extends false ? readonly [] : readonly [Part];
	type Decisions = readonly [
		...DecisionsOf<N, readonly [typeof Create, typeof Update, typeof Archive]>,
		...Back<DecisionFor<N, typeof Restore>>,
		...DecisionsOf<N, Cs>
	];
	type Events = readonly [
		typeof Created,
		typeof Updated,
		typeof Archived,
		...Back<typeof Restored>,
		...ReadonlyArray<Cs[number]['events'][number]>
	];
	const recorded = [Created, Updated, Archived, ...(restores ? [Restored] : []), ...events];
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
			const relations = relationsIn(asked, schema).map((relation) => ({
				...relation,
				name: `${relation.field} chosen`,
				target: chosenFrom(relation.relation(), `The input ${relation.field} of ${command.tag}`)
			}));
			const choicesIn = (
				input: object,
				reads: Readonly<Record<string, readonly Read[]>>
			): Choices => {
				const values = new Map(inputValuesOf(asked, input));
				const chosen = (field: string) => relations.filter(({ input }) => input === field);
				const stateOf = (name: string, id: string) =>
					reads[name]?.find((read) => read.id === id)?.state ?? null;
				return {
					check: (person, fields, stored) => {
						const among = fields.flatMap(chosen);
						const long = among.find(
							({ field }) => addedIn(values.get(field)).length > MOST_REFERENCES
						);
						if (long) return tooManyReferences(long.field, MOST_REFERENCES);
						return checkChosen(
							holds as Holds,
							person,
							among.flatMap((relation): readonly Chosen[] => {
								const { field, input, inner, name, target } = relation;
								const value = values.get(input);
								if (inner !== undefined) {
									const parts = new Map(
										partsHeldIn(stored?.[input]).map((part) => [part.id, part[inner]])
									);
									return referredIn(relation, value)
										.filter(({ part = '', id }) => parts.get(part) !== id)
										.map(({ path, id }) => ({
											field: path,
											target,
											id,
											state: stateOf(name, id)
										}));
								}
								const added = addedIn(value);
								const held = idsIn(stored?.[field]);
								return namedIn(value).map((id) => ({
									field,
									target,
									id,
									state: stateOf(name, id),
									isHeld: held.includes(id),
									isRemoved: !added.includes(id)
								}));
							})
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
							relations.map((relation) => [
								relation.name,
								readFor(relation, values.get(relation.input))
							])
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
		...(restores ? [decisionOn(self, Restore as Domain.Command.Any, restore)] : []),
		...commands.map((command) => decisionOn(self, command, own(command)))
	]);

	const made = Object.assign(aggregate, {
		schema: shown,
		sees,
		access: Object.defineProperties(
			{ archivedBy: { hidden: ({ person }: { readonly person: Person }) => !mayOpen(person) } },
			Object.getOwnPropertyDescriptors(access ?? {})
		),
		checks,
		writes: right,
		editable,
		Created,
		Updated,
		Archived,
		Create,
		Update,
		Archive,
		...((restores ? { Restored, Restore } : {}) as Restores extends false
			? object
			: { readonly Restored: typeof Restored; readonly Restore: typeof Restore })
	});
	return Object.defineProperty(made, 'decisions', {
		get(this: Domain.Aggregate.Any) {
			return decisionsOn(this);
		}
	}) as typeof made & { readonly decisions: Decisions };
};

export const aggregateWith =
	<Session extends Right, Person extends Actor>(setup: Setup<Session, Person>) =>
	<
		const N extends string,
		S extends RecordSchema,
		W extends Right,
		const Cs extends readonly OwnCommand[] = readonly [],
		const Restores extends boolean = true
	>(
		name: N,
		options: Options<N, S, Session, W, Person, Cs, Restores> & WithDecide<S, Cs>
	) =>
		buildAggregate(setup, name, options);
