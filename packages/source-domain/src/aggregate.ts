import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import type { Key as AggregateKey } from '@alchemy.run/domain/Aggregate';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	CHECKED,
	checkCarries,
	checksOf,
	differencesIn,
	fileFieldsOf,
	fileTakenIn,
	holdsEntries,
	holdsReferences,
	inputNamesOf,
	inputValuesOf,
	keepOffers,
	keepUse,
	MOST_PARTS,
	MOST_REFERENCES,
	heldTakenIn,
	secretsIn,
	ownerOf,
	type HoldsFile,
	type SecretOf,
	type OffersIn,
	type Command,
	type ListedIn,
	type ReferenceOf,
	referredIn,
	refuse,
	refuseUnknown,
	relationsIn,
	remembered,
	repeatedIn,
	secretTakenIn,
	strayReferenceIn,
	strayTextIn,
	takesUnread,
	withArticle,
	wordsOf,
	type Mistake,
	type RecordSchema,
	type Relation,
	type Right,
	type Rule
} from '#repo/core/internal';
import {
	evolveFiles,
	FILE_PASTS,
	FilesAlone,
	filesOf,
	HeldFile,
	withFiles,
	type Attaching,
	type FilesOf
} from './attaching.ts';
import type { BringTo } from './bringing.ts';
import type { Held, Read, Snapshot, Step } from './deciding.ts';
import {
	DELETION_PASTS,
	DeletedState,
	deletionOf,
	evolveDeleted,
	type Deletion,
	type DeletionOf
} from './deletion.ts';
import type { FileStore } from './files/store.ts';
import {
	changesOf,
	inputsOf,
	type Changed,
	type Changes,
	isSnapshotOf,
	type PartOf,
	type Readable,
	recordOf,
	snapshotOf,
	stampedOf,
	type Actor,
	type Flat,
	type Kept,
	type Recorded
} from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { late } from './late.ts';
import { eventOf } from './generated.ts';
import { checkOffers, checkTold, type HeldOn, type OffersOn } from './offers.ts';
import { chosenFrom, mayOpenWith } from './origin.ts';
import { checkWhole, namedIn, nameOfRead, type Holds } from './named.ts';
import { checkNames } from './own-names.ts';
import { Place, reorderedOf, withinOf, withPlace, type Ordered } from './ordering.ts';
import {
	changedMeanwhileOf,
	FieldClosed,
	FileRefused,
	GapFull,
	OrderChanged,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordTaken,
	RecordUnfit,
	ReferenceRefused,
	Touch,
	unfitMistake,
	type ChangedMeanwhile
} from './refusals.ts';

import type { Checked, RulesOn } from './sight.ts';
import {
	gapFor,
	goneFor,
	heldFor,
	needsStanding,
	standingFor,
	Standings,
	takenFor,
	together
} from './standing.ts';
import { secretPartsOf, type SecretParts, type SecretPartsOf } from './secret-parts.ts';
import { checkSecretsOf, onlyThese, StrictCommand, withoutCommitsOf } from './strict.ts';
import {
	checkUnique,
	linesOfUnique,
	PilasterTaken,
	PilasterValueTaken,
	PLACES,
	placesGiven,
	placesIn,
	solesOf,
	takesValues
} from './taken.ts';
import { toldBy } from './told.ts';
import {
	checkHiddenUse,
	checkUse,
	linesOfUse,
	useOf,
	withHiddenUse,
	type DerivesOn,
	type WhenOn
} from './use.ts';

export type AskerKey<Id, Person> = Context.Key<Id, Person> & {
	readonly schema: Schema.Codec<Person, unknown>;
};

export interface Setup<Session extends Right, Person extends Actor> {
	readonly session: Session;
	readonly person: AskerKey<unknown, Person>;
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

const PARTS = ['Create', 'Update'] as const;
const PASTS = ['Created', 'Updated', 'Archived'] as const;
type HoldsSecret<S> = [SecretOf<S>] extends [never] ? false : true;
type TakenName<S, N extends string> =
	| (HoldsFile<S> extends true ? `Request${N}File` | `Sweep${N}` : never)
	| (HoldsSecret<S> extends true ? `Show${N}Secret` : never);
type TakenPast<S, N extends string> =
	| (HoldsFile<S> extends true ? `${N}${(typeof FILE_PASTS)[number]}` : never)
	| (HoldsSecret<S> extends true ? `${N}SecretShown` : never);
type PartOfName<Archives, Restores, Deletes, Orders> =
	| (typeof PARTS)[number]
	| ([Orders] extends [never] ? never : 'Reorder')
	| (Archives extends false ? never : 'Archive')
	| (Restores extends false ? never : 'Restore')
	| ([Deletes] extends [never] ? never : 'Delete');
type PastOfName<Restores, Deletes, Orders> =
	| (typeof PASTS)[number]
	| ([Orders] extends [never] ? never : 'Reordered')
	| (Restores extends false ? never : 'Restored')
	| ([Deletes] extends [never] ? never : (typeof DELETION_PASTS)[number]);

const takenMistake = <Tag extends string>(tag: Tag) =>
	`The aggregate makes ${tag} itself, so give yours another name` as const;
const eventMistake = <Tag extends string>(tag: Tag) =>
	`${tag} needs one event, made with snapshotOf and the schema of the aggregate` as const;
const replyMistake = <Tag extends string>(tag: Tag) =>
	`${tag} has a reply, and the aggregate gives none for an own command. Leave the reply out` as const;
const followedMistake = (tag: string, field: string, path: string) =>
	`${tag} takes ${field}, and ${path} follows it in offers, so it needs the rejection ReferenceRefused for a record that no longer fits`;
const weighedMistake = (name: string, tag: string, field: string, path: string) =>
	`offers of ${name} has ${path} with has, and ${tag} sets ${field}. The server weighs has in Create and Update alone, so leave one of the two out`;
const missingMistake = <Tag extends string>(tag: Tag) =>
	`${tag} needs the rejection RecordMissing for a record that the person may not see` as const;
const rightMistake = <Tag extends string>(tag: Tag) =>
	`${tag} carries no right besides the session, so everybody who is signed in could send it. Add the right to its middleware` as const;
const decideMistake = <Tag extends string>(tag: Tag) => `${tag} needs its rule in decide` as const;
const closedMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which has an access rule, so it needs the rejection FieldClosed for a person who may not set it`;
const chosenMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which refers to another record, so it needs the rejection ReferenceRefused for one that the person may not choose`;
const fileMistake = (tag: string, field: string) =>
	`${tag} takes a file in ${field}, so it needs the rejection FileRefused for one that the record does not know`;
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
const secretMistake = (tag: string, field: string) =>
	`${tag} takes a secret in ${field}, so it needs the rejection RecordUnfit for one that was sealed for another record`;
const innerMistake = (tag: string, field: string) =>
	`${tag} takes a secret inside ${field}, where nobody checks it. Take it as an input of its own or in a plain Schema.Struct`;
const REVEALS_NOTHING = 'reveals names who may read a secret, and no field here holds one';
const heldMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which holds several values, so it needs the rejection RecordUnfit for a list that is too long or a value that is missing`;
const repeatedMistake = (tag: string, field: string) =>
	`${tag} takes ${field} twice, and only one of the two is checked. Give one of them another name, with refersTo for its record`;
export const ruleMistake = <F extends string>(field: F) =>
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
	Archives extends boolean,
	Restores extends boolean,
	Deletes extends Right,
	Orders extends Ordered
> = C['tag'] extends `${PartOfName<Archives, Restores, Deletes, Orders>}${N}` | TakenName<S, N>
	? Mistake<ReturnType<typeof takenMistake<C['tag']>>>
	: C['events'] extends readonly [infer E extends Domain.Event.Any]
		? E['tag'] extends `${N}${PastOfName<Restores, Deletes, Orders>}` | TakenPast<S, N>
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
	Archives extends boolean,
	Restores extends boolean,
	Deletes extends Right,
	Orders extends Ordered
> = {
	readonly [I in keyof Cs]: Fits<N, S, Session, W, Cs[I], Archives, Restores, Deletes, Orders>;
};

export interface Options<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right,
	Person,
	Cs extends readonly OwnCommand[],
	Archives extends boolean,
	Restores extends boolean,
	Deletes extends Right,
	Orders extends Ordered,
	De = unknown
> {
	readonly schema: S & Flat<S>;
	readonly right: W;
	readonly archives?: Archives;
	readonly restores?: Restores;
	readonly deletes?: Deletes;
	readonly ordered?: Orders;
	readonly sees?: (person: Person) => Domain.Filter<Readable<S> & Schema.Struct.Type<Kept>>;
	readonly access?: RulesOn<Ruled<S>, Person, Readable<Recorded<S>>>;
	readonly offers?: OffersIn;
	readonly reveals?: Right;
	readonly when?: WhenOn<S>;
	readonly derives?: DerivesOn<S, De>;
	readonly unique?: ReadonlyArray<Alone<S> | readonly [Alone<S>, Alone<S>, ...Array<Alone<S>>]>;
	readonly commands?: Cs & EachFits<N, S, Session, W, Cs, Archives, Restores, Deletes, Orders>;
	readonly decide?: Decide<S, Cs>;
}

type Ruled<S extends RecordSchema> = Exclude<keyof S['fields'], 'id'>;
type Alone<S extends RecordSchema> = Ruled<S> & string;
type WithAccess<S extends RecordSchema, Person, Ac> = {
	readonly access?: Checked<Ac, Ruled<S>, Person, Readable<Recorded<S>>>;
};

type WithReveals<S extends RecordSchema, V extends Right> = {
	readonly reveals?: HoldsSecret<S> extends true ? V : Mistake<typeof REVEALS_NOTHING>;
};

type WithDecide<S extends RecordSchema, Cs extends readonly OwnCommand[]> = Cs extends readonly []
	? unknown
	: { readonly decide: Decide<S, Cs> };

type Refusing<S extends RecordSchema> =
	HoldsFile<S> extends true ? readonly [typeof FileRefused] : readonly [];

type Known<C> = Extract<C, Domain.Command.Any>;

export type DecisionFor<N extends string, C> = DecisionClass<
	Known<C>,
	{ readonly record: Domain.Aggregate.Any & { readonly aggregateName: N } }
>;

type DecisionsOf<N extends string, Cs extends readonly unknown[]> = {
	readonly [I in keyof Cs]: DecisionFor<N, Cs[I]>;
};

type Listing<S extends RecordSchema> = [ListedIn<S, ReferenceOf<S>>] extends [never]
	? readonly []
	: readonly [typeof Standings];

export const readFor = (relation: Relation, value: unknown) =>
	relation.inner === undefined
		? namedIn(value)
				.filter((id) => id !== '')
				.slice(0, 2 * MOST_REFERENCES)
		: [...new Set(referredIn(relation, value).map(({ id }) => id))].slice(0, 2 * MOST_PARTS);

const evolveWith =
	(fields: Schema.Struct.Fields) =>
	(before: Held | DeletedState | null, { record, by }: Snapshot): Held => {
		const held = before && 'record' in before ? before : null;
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

const checkGuards = (
	command: OwnCommand & Command,
	{ right, access = {} }: { readonly right: Right; readonly access?: object },
	session: Right
) => {
	const { tag, rejects, middleware } = command;
	const unread = Object.keys(access).find((field) => takesUnread(command, field));
	if (unread !== undefined) refuse(unreadMistake(tag, unread));
	const ruled = inputNamesOf(command).find((field) => field in access);
	if (ruled !== undefined && !rejects.includes(FieldClosed)) refuse(closedMistake(tag, ruled));
	checkCarries(command, session);
	if (right !== session && middleware.every((each) => each === session)) refuse(rightMistake(tag));
};

const checkOwn = (
	command: OwnCommand & Command,
	name: string,
	{
		schema,
		access = {},
		offers = {},
		when = {},
		derives = {},
		decide = {},
		archives = true,
		restores = true,
		deletes,
		ordered
	}: {
		readonly schema: RecordSchema;
		readonly access?: object;
		readonly offers?: OffersIn;
		readonly when?: object;
		readonly derives?: object;
		readonly decide?: object;
		readonly archives?: boolean;
		readonly restores?: boolean;
		readonly deletes?: Right;
		readonly ordered?: Ordered;
	}
) => {
	const { tag, events, rejects, reply } = command;
	const [event, ...others] = events as ReadonlyArray<
		Domain.Event.Any & { readonly fields: Schema.Struct.Fields }
	>;
	const parts = [
		...PARTS,
		...(archives ? ['Archive'] : []),
		...(restores ? ['Restore'] : []),
		...(deletes ? ['Delete'] : []),
		...(ordered ? ['Reorder'] : [])
	];
	const pasts = [
		...PASTS,
		...(restores ? ['Restored'] : []),
		...(deletes ? DELETION_PASTS : []),
		...(ordered ? ['Reordered'] : [])
	];
	const holdsFiles = fileFieldsOf(schema.fields).length > 0;
	const holdsSecrets = secretsIn(schema.fields).length > 0;
	const taken = [
		...parts.map((part) => `${part}${name}`),
		...(holdsFiles ? [`Request${name}File`, `Sweep${name}`] : []),
		...(holdsSecrets ? [`Show${name}Secret`] : [])
	];
	const past = [
		...pasts,
		...(holdsFiles ? FILE_PASTS : []),
		...(holdsSecrets ? ['SecretShown'] : [])
	];
	if (taken.includes(tag)) refuse(takenMistake(tag));
	if (!('id' in command.fields)) refuse(`${tag} needs the input id`);
	if (!event || others.length > 0) return refuse(eventMistake(tag));
	if (past.some((each) => event.tag === `${name}${each}`)) refuse(takenMistake(event.tag));
	if (!isSnapshotOf(schema, event.fields)) refuse(eventMistake(tag));
	if (!rejects.includes(RecordMissing)) refuse(missingMistake(tag));
	const isRuled = Object.keys({ ...when, ...derives }).length > 0;
	const mayRefuse = isRuled || checksOf(schema).filters.length > 0;
	if (mayRefuse && !rejects.includes(RecordUnfit)) refuse(unfitMistake(tag));
	const guarded = inputNamesOf(command).filter((field) => field in access);
	const twice = repeatedIn(guarded);
	if (twice) refuse(twiceMistake(tag, twice));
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
	const [followed] = Object.entries(offers).flatMap(([path, { follows = [] }]) =>
		follows
			.filter((field) => inputNamesOf(command).includes(path.includes('.') ? path : field))
			.map((field) => ({ path, field }))
	);
	if (followed && !rejects.includes(ReferenceRefused))
		refuse(followedMistake(tag, followed.field, followed.path));
	const [weighed] = Object.entries(offers).flatMap(([path, { follows = [], has }]) =>
		has
			? [path, ...follows]
					.filter((field) => inputNamesOf(command).includes(field.split('.')[0] ?? ''))
					.map((field) => ({ path, field }))
			: []
	);
	if (weighed) refuse(weighedMistake(name, tag, weighed.field, weighed.path));
	const file = fileTakenIn(command);
	if (file !== undefined && !rejects.includes(FileRefused)) refuse(fileMistake(tag, file));
	const secret = secretTakenIn(command);
	if (secret && !secret.isWhole) refuse(innerMistake(tag, secret.field));
	if (secret && !rejects.includes(RecordUnfit)) refuse(secretMistake(tag, secret.field));
	const list = relations.find(({ isList }) => isList)?.field;
	const held = heldTakenIn(command);
	if (!rejects.includes(RecordUnfit)) {
		if (list !== undefined) refuse(longMistake(tag, list, 'references'));
		if (held)
			refuse(held.isParts ? longMistake(tag, held.field, 'parts') : heldMistake(tag, held.field));
	}
	if (reply) refuse(replyMistake(tag));
	if (typeof (decide as Readonly<Record<string, unknown>>)[tag] !== 'function')
		refuse(decideMistake(tag));
};

const OPTIONS: Record<
	| keyof Options<
			string,
			RecordSchema,
			Right,
			Right,
			never,
			readonly OwnCommand[],
			boolean,
			boolean,
			Right,
			Ordered
	  >
	| 'decide',
	true
> = {
	schema: true,
	right: true,
	archives: true,
	restores: true,
	deletes: true,
	ordered: true,
	sees: true,
	access: true,
	offers: true,
	reveals: true,
	derives: true,
	when: true,
	unique: true,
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
	const Archives extends boolean,
	const Restores extends boolean,
	Deletes extends Right,
	const Orders extends Ordered,
	const Ac,
	V extends Right,
	const De
>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	name: N,
	options: Options<N, S, Session, W, Person, Cs, Archives, Restores, Deletes, Orders, De> &
		WithAccess<S, Person, Ac>
) => {
	if (CHECKED) refuseUnknown(name, options, OPTIONS);
	const {
		right,
		sees,
		commands = [],
		decide = {},
		archives = true,
		restores = true,
		deletes,
		ordered,
		offers = {},
		unique: kept = [],
		reveals
	} = options;
	const use = useOf(options);
	const asking = asker as AskerKey<never, Person>;
	const schema: S = options.schema;
	if (CHECKED) checkNames(name, schema.fields);
	const record = recordOf<S>(options.schema);
	const alone = kept.filter((each) => typeof each === 'string');
	const shown = keepUse(keepOffers(stampedOf<S>(name, record), offers), { ...use, unique: alone });
	if (CHECKED) {
		checkOffers(name, shown);
		checkUse(name, schema, use, options.access as never);
		checkUnique(name, schema, kept, use, options.access as never);
	}
	const unique = solesOf(schema, kept);
	checkHiddenUse(name, use, options.access as never);
	const access = withHiddenUse(options.access ?? {}, use) as typeof options.access;
	checkTold(name, shown, access);
	const snapshot = snapshotOf<S>(options.schema);
	const middleware = [...new Set<Right>([session, right])] as unknown as readonly [Session, W];
	const checks = checksOf(schema);
	const changes = changesOf<S, keyof De>(name, schema, use.derives);
	const editable = Object.keys(changes);
	const edits = Struct.omit(schema.fields, ['id'] as never) as Schema.Struct.Fields;
	const reply = {
		record: Schema.NullOr(Schema.Struct({ id: Schema.String, revision: Schema.Int }))
	};
	const changed = Schema.optionalKey(Schema.Array(Schema.String));
	const guarded = { schema: record, sees, access: access ?? {} } as never;
	for (const command of commands as ReadonlyArray<OwnCommand & Command>) {
		if (CHECKED) {
			checkOwn(command, name, options);
			checkSecretsOf(name, command);
		}
		checkGuards(command, options, session);
	}
	const ruled = Object.keys(access ?? {}).find((field) => !(field in edits));
	if (ruled !== undefined) refuse(ruleMistake(ruled));

	const ChangedMeanwhile: ChangedMeanwhile<S> = changedMeanwhileOf(record);
	const Created = eventOf(`${name}Created` as `${N}Created`, snapshot);
	const Updated = eventOf(`${name}Updated` as `${N}Updated`, snapshot);
	const Archived = eventOf(`${name}Archived` as `${N}Archived`, snapshot);
	const Restored = eventOf(`${name}Restored` as `${N}Restored`, snapshot);
	const Reordered = reorderedOf<N, S>(name, options.schema);
	const ordering = ordered && { within: withinOf(name, schema, ordered), Reordered };

	const one = withArticle(wordsOf(name).toLowerCase());
	const deletion = (deletes && deletionOf(name, session, deletes)) as unknown as
		Deletion | undefined;
	const holdsFiles = fileFieldsOf(schema.fields).length > 0;
	const files = (holdsFiles && filesOf(name, schema, middleware, deletion)) as Attaching | false;
	const holdsSecrets = secretsIn(schema.fields).length > 0;
	if (CHECKED && reveals && !holdsSecrets) refuse(REVEALS_NOTHING);
	const readings = holdsSecrets ? secretPartsOf(name, schema, reveals as V | undefined) : undefined;
	const refusesFiles = (holdsFiles ? [FileRefused] : []) as unknown as Refusing<S>;
	const asked = {
		aggregate: () => aggregate as unknown as Domain.Aggregate.Any,
		schema,
		holds: holds as Holds
	};
	const asksOthers = Object.values(offers).some(({ has }) => has);
	const offering = { ...asked, shown };
	const isUnique = unique.length > 0;
	const taking = { ...asked, shown, unique };
	const claimed = (isUnique ? [PilasterValueTaken] : []) as unknown as readonly [];
	const claiming = <C>(command: C) =>
		isUnique ? withoutCommitsOf(PilasterTaken.aggregateName, command) : command;
	const creating = asksOthers || isUnique ? [...middleware, Standings] : middleware;
	const Creating = StrictCommand(
		`Create${name}` as `Create${N}`,
		{
			middleware: creating as unknown as readonly [Session, W],
			input: { id: Schema.String, ...inputsOf<S, keyof De>(name, schema, use) },
			events: [Created, ...claimed],
			rejects: [
				RecordIdRefused,
				RecordExists,
				RecordTaken,
				FieldClosed,
				RecordOutOfSight,
				ReferenceRefused,
				RecordUnfit,
				...refusesFiles
			],
			reply
		},
		{
			description: FOR_TOOLS
				? `Create ${one}. Give it an id that is not in use, such as a new UUID.${linesOfUse(schema, use)}${linesOfUnique(kept)}`
				: ''
		}
	);
	const beforeCreate = [
		...(asksOthers ? [heldFor({ ...offering, creates: (input) => [input] })] : []),
		...(isUnique ? [takenFor(taking, 'create')] : [])
	];
	const Create =
		beforeCreate.length > 0
			? needsStanding(claiming(Creating), together(...beforeCreate))
			: Creating;
	const reads = [
		...(Object.values(schema.fields).some(holdsReferences) ? [goneFor(asked)] : []),
		...(asksOthers ? [heldFor(offering)] : []),
		...(isUnique ? [takenFor(taking, 'update')] : [])
	];
	const listing = reads.length > 0 ? [...middleware, Standings] : middleware;
	const Updating = StrictCommand(
		`Update${name}` as `Update${N}`,
		{
			middleware: listing as unknown as readonly [Session, W, ...Listing<S>],
			input: {
				id: Schema.String,
				revision: Schema.Int,
				changes: onlyThese(changes)
			},
			events: [Updated, ...claimed],
			rejects: [
				RecordMissing,
				RecordTaken,
				RecordArchived,
				ChangedMeanwhile,
				FieldClosed,
				RecordOutOfSight,
				ReferenceRefused,
				RecordUnfit,
				...refusesFiles
			],
			reply: { ...reply, changed }
		},
		{
			description: FOR_TOOLS
				? `Change ${one}. Send only the fields that change, and the revision that you read last. The answer names the fields that this command changed, and a list of keys and values once for each changed key.${linesOfUse(schema, use)}${linesOfUnique(kept)}`
				: ''
		},
		isUnique ? PLACES : {}
	);
	const Update =
		reads.length > 0 ? needsStanding(claiming(Updating), together(...reads)) : Updating;
	const Archive = StrictCommand(
		`Archive${name}` as `Archive${N}`,
		{
			middleware,
			input: { id: Schema.String },
			events: [Archived],
			rejects: [RecordMissing, RecordArchived]
		},
		{
			description: FOR_TOOLS
				? `Archive ${one}. It will leave the list, and nobody can change it while it is archived.`
				: ''
		}
	);
	const Restore = needsStanding(
		StrictCommand(
			`Restore${name}` as `Restore${N}`,
			{
				middleware: [...middleware, Standings] as const,
				input: { id: Schema.String },
				events: [Restored],
				rejects: [RecordMissing, RecordNotArchived, ReferenceRefused]
			},
			{
				description: FOR_TOOLS
					? `Bring back ${one} from the archive, with each value that it had.`
					: ''
			}
		),
		standingFor(asked)
	);
	const Reordering = StrictCommand(
		`Reorder${name}` as `Reorder${N}`,
		{
			middleware: [...middleware, Standings] as const,
			input: {
				id: Schema.String,
				after: Schema.NullOr(Schema.String),
				before: Schema.NullOr(Schema.String)
			},
			events: [Reordered],
			rejects: [RecordMissing, RecordArchived, OrderChanged, GapFull]
		},
		{
			description: FOR_TOOLS
				? `Move ${one} in the order of its list. after is the id of the record above its new place, or null at the top. before is the id of the one below, or null at the end.`
				: ''
		}
	);
	const Reorder = ordering
		? needsStanding(Reordering, gapFor({ ...asked, shown, ordering }))
		: Reordering;

	const mayOpen = mayOpenWith(holds as Holds, shown);
	const replyTo = (
		held: Held | null,
		events: readonly unknown[]
	): { readonly record: object | null } => ({
		record: held && events.length > 0 ? Struct.pick(held.record, ['id', 'revision']) : null
	});
	const changedNow = (held: Held | null, events: readonly unknown[]) => {
		const now = events.length > 0 ? held?.record.revision : undefined;
		const known = toldBy(events[0]);
		return (held?.touched ?? [])
			.filter(({ field, revision }) => revision === now && known.includes(ownerOf(edits, field)))
			.map(({ field }) => {
				const owner = ownerOf(edits, field);
				return holdsEntries(edits[owner] ?? Schema.Never) ? owner : field;
			});
	};

	const recording = ordering ? withPlace(ordering, evolveWith(edits)) : evolveWith(edits);
	const evolve = files ? withFiles(schema, recording) : recording;
	const events = commands.flatMap(({ events }) => events);
	for (const command of commands) takesValues(command, unique, takenFor(taking, command));
	const held = Schema.Struct({
		record: snapshot.record,
		touched: Schema.Array(Touch),
		archivedBy: Schema.NullOr(Schema.String),
		...((ordering ? { place: Place } : {}) as object)
	});
	const holding = files
		? Schema.Struct({
				...held.fields,
				files: Schema.Array(HeldFile).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
			})
		: held;
	const states = [...(deletion ? [DeletedState] : []), holding, ...(files ? [FilesAlone] : [])];
	const state = Schema.NullOr(
		states.length > 1 ? Schema.Union(states) : holding
	) as unknown as Schema.NullOr<
		HoldsFile<S> extends true
			? Schema.Union<
					readonly [
						...([Deletes] extends [never] ? readonly [] : readonly [typeof DeletedState]),
						typeof held,
						typeof FilesAlone
					]
				>
			: [Deletes] extends [never]
				? typeof held
				: Schema.Union<readonly [typeof DeletedState, typeof held]>
	>;
	type Files = FilesOf<N, Session, W>;
	type WithFiles<Part> = HoldsFile<S> extends true ? readonly [Part] : readonly [];
	type Readings = SecretPartsOf<N, V>;
	type Gone = DeletionOf<N, Session, Deletes>;
	type Away<Part> = Archives extends false ? readonly [] : readonly [Part];
	type Placed<Part> = [Orders] extends [never] ? readonly [] : readonly [Part];
	type Back<Part> = Restores extends false ? readonly [] : readonly [Part];
	type Decisions = readonly [
		...DecisionsOf<N, readonly [typeof Create, typeof Update]>,
		...Away<DecisionFor<N, typeof Archive>>,
		...Back<DecisionFor<N, typeof Restore>>,
		...([Deletes] extends [never] ? readonly [] : readonly [DecisionFor<N, Gone['Delete']>]),
		...Placed<DecisionFor<N, typeof Reorder>>,
		...WithFiles<DecisionFor<N, Files['RequestFile']>>,
		...([V] extends [never] ? readonly [] : readonly [DecisionFor<N, Readings['ShowSecret']>]),
		...DecisionsOf<N, Cs>
	];
	type OwnRestored = Extract<Cs[number]['events'][number], { readonly tag: `${N}Restored` }>;
	type Events = readonly [
		typeof Created,
		typeof Updated,
		typeof Archived,
		...([OwnRestored] extends [never] ? readonly [typeof Restored] : readonly []),
		...([Deletes] extends [never]
			? readonly []
			: readonly [Gone['Deleted'], Gone['ErasureDue'], Gone['Emptied'], Gone['Erased']]),
		...Placed<typeof Reordered>,
		...WithFiles<Files['FileRequested']>,
		...WithFiles<Files['FilesReleased']>,
		...(HoldsSecret<S> extends true ? readonly [Readings['SecretShown']] : readonly []),
		...ReadonlyArray<Cs[number]['events'][number]>
	];
	const isNamedAgain = events.some(({ tag }) => tag === Restored.tag);
	const recorded = [
		Created,
		Updated,
		Archived,
		...(isNamedAgain ? [] : [Restored]),
		...(ordering ? [ordering.Reordered] : []),
		...events
	];
	const aggregate = Domain.Aggregate<
		N,
		typeof Schema.String,
		typeof state,
		WithFiles<Files['Sweep']>,
		Events
	>(name, {
		id: Schema.String,
		state,
		initial: null,
		events: [
			...recorded,
			...(deletion ? DELETION_PASTS.map((past) => deletion[past]) : []),
			...(files ? FILE_PASTS.map((past) => files[past]) : []),
			...(readings ? [readings.SecretShown] : [])
		],
		evolve: {
			...Object.fromEntries(recorded.map(({ tag }) => [tag, evolve])),
			...(deletion && evolveDeleted(deletion)),
			...(files && evolveFiles(files)),
			...(readings && { [readings.SecretShown.tag]: (held: unknown) => held })
		},
		...(files && {
			commands: [files.Sweep],
			keyOf: ({ id }: { readonly id: string }) => id,
			decide: {
				[files.Sweep.tag]: (held: unknown, input: { readonly id: string }) =>
					Effect.flatMap(deciding, ({ decide }) =>
						decide(files.Sweep, 'sweep', { held, input, relations: [], reads: {} })
					)
			}
		})
	} as never);

	const deciding = late(
		() => import('./deciding.ts'),
		({ decidingWith }) =>
			decidingWith({
				schema,
				shown,
				guarded,
				checks,
				edits,
				asking,
				holds: holds as Holds,
				decide,
				ChangedMeanwhile: ChangedMeanwhile as never,
				events: { Created, Updated, Archived, Restored },
				deletion,
				files: files || undefined,
				ordering,
				readings: readings as SecretParts | undefined,
				name,
				unique,
				rejects: { update: Update.rejects, archive: Archive.rejects, restore: Restore.rejects },
				restoring: Restore.tag
			})
	);
	const bringing = late(
		() => import('./bringing.ts'),
		({ bringWith }) =>
			bringWith({
				name,
				aggregate: aggregate as never,
				schema,
				stored: record,
				shown,
				checks,
				checkLength: (values) => Effect.flatMap(deciding, ({ checkLength }) => checkLength(values)),
				archives,
				ordering: ordering || undefined,
				unique,
				events: { Created, Updated, Archived }
			})
	);

	const decisionOn = (self: Domain.Aggregate.Any, command: Domain.Command.Any, step: Step) =>
		Domain.Decision(command, () => {
			const asked = command as unknown as Command;
			const claims = command.events.includes(PilasterValueTaken as never);
			const relations = (
				step === 'request' || step === 'show' ? [] : relationsIn(asked, schema)
			).map((relation) => ({
				...relation,
				name: nameOfRead(relation.field),
				target: chosenFrom(relation.relation(), `The input ${relation.field} of ${command.tag}`)
			}));
			return {
				reads: {
					record: self,
					...(claims && { taken: PilasterTaken }),
					...Object.fromEntries(
						relations.map(({ name, target }) => [name, target.origin.aggregate])
					)
				},
				keyOf: (input: { readonly id: string }) => {
					const values = new Map(inputValuesOf(asked, input));
					return {
						record: input.id,
						...(claims && {
							taken:
								(step === 'update' && placesGiven(input)) ||
								placesIn(name, unique, Object.fromEntries(values))
						}),
						...Object.fromEntries(
							relations.map((relation) => [
								relation.name,
								readFor(relation, values.get(relation.input))
							])
						)
					};
				},
				decide: (
					{ record, taken, ...reads }: { readonly record: Read; readonly taken?: readonly Read[] },
					input: object
				) =>
					Effect.gen(function* () {
						const { decide, take } = yield* deciding;
						const held = record.state;
						const events = yield* decide(command, step, { held, input, relations, reads });
						return [
							...events.map(record.record),
							...(yield* take(command.tag, { id: record.id, held, events, taken }))
						];
					}),
				...(command.reply && {
					reply: (
						{ record }: { readonly record: Held | null },
						events: ReadonlyArray<{ readonly key?: string }>
					) =>
						step === 'request'
							? { key: events[0]?.key }
							: {
									...replyTo(record, events),
									...(step === 'update' && { changed: changedNow(record, events) })
								}
				})
			} as never;
		});

	const decisionsOn = memoize((self: Domain.Aggregate.Any) => [
		decisionOn(self, Create as unknown as Domain.Command.Any, 'create'),
		decisionOn(self, Update, 'update'),
		...(archives ? [decisionOn(self, Archive, 'archive')] : []),
		...(restores ? [decisionOn(self, Restore as Domain.Command.Any, 'restore')] : []),
		...(deletion ? [decisionOn(self, deletion.Delete, 'delete')] : []),
		...(ordering ? [decisionOn(self, Reorder, 'reorder')] : []),
		...(files ? [decisionOn(self, files.RequestFile, 'request')] : []),
		...(readings && reveals ? [decisionOn(self, readings.ShowSecret, 'show')] : []),
		...commands.map((command) => decisionOn(self, command, 'own'))
	]);

	const made = Object.assign(aggregate, {
		schema: shown,
		sees,
		access: Object.defineProperties(
			{ archivedBy: { hidden: ({ person }: { readonly person: Person }) => !mayOpen(person) } },
			Object.getOwnPropertyDescriptors(access ?? {})
		) as { readonly archivedBy: Pick<Required<Rule<Person, never>>, 'hidden'> } & Ac,
		checks,
		uniqueFields: unique,
		writes: right,
		editable,
		Created,
		Updated,
		Archived,
		Create,
		Update,
		bring: ((rows, options) =>
			Effect.flatMap(bringing, (bring) => bring(rows as never, options))) as BringTo<
			AggregateKey<N>,
			S,
			Archives,
			Orders,
			| (HoldsFile<S> extends true ? FileStore : never)
			| ([SecretOf<S>] extends [never] ? never : Domain.Vault)
		>,
		...((archives ? { Archive } : {}) as Archives extends false
			? object
			: { readonly Archive: typeof Archive }),
		...((restores ? { Restored, Restore } : {}) as Restores extends false
			? object
			: { readonly Restored: typeof Restored; readonly Restore: typeof Restore }),
		...((ordering ? { ordering, Reordered, Reorder } : {}) as [Orders] extends [never]
			? object
			: {
					readonly ordering: typeof ordering;
					readonly Reordered: typeof Reordered;
					readonly Reorder: typeof Reorder;
				}),
		...((deletion ?? {}) as [Deletes] extends [never] ? object : Gone),
		...((files || {}) as HoldsFile<S> extends true ? Files : object),
		...((readings ?? {}) as HoldsSecret<S> extends true ? Readings : object)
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
		const Archives extends boolean = true,
		const Restores extends boolean = true,
		Deletes extends Right = never,
		const Orders extends Ordered<Exclude<keyof S['fields'], 'id'> & string> = never,
		const Ac extends RulesOn<Ruled<S>, Person, Readable<Recorded<S>>> = Record<never, never>,
		const Of = unknown,
		V extends Right = never,
		Held = unknown,
		const De = unknown
	>(
		name: N,
		options: Options<N, S, Session, W, Person, Cs, Archives, Restores, Deletes, Orders, De> &
			WithDecide<S, Cs> &
			WithAccess<S, Person, Ac> &
			WithReveals<S, V> & { readonly offers?: OffersOn<S, Of, Held> & HeldOn<S, Of, Held> }
	) =>
		buildAggregate<N, S, Session, W, Person, Cs, Archives, Restores, Deletes, Orders, Ac, V, De>(
			setup,
			name,
			options
		);
