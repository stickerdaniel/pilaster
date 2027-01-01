import type * as Cause from 'effect/Cause';
import { memoize } from 'effect/Function';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import * as Struct from 'effect/Struct';
import type { UnionToIntersection } from 'effect/Types';
import { CHECKED } from './checked.ts';
import { acceptsNull, isEmpty, isList } from './ast.ts';
import { declare, refuse, repeatedIn, type Mistake } from './declare.ts';
import {
	defaultMistake,
	fieldOf,
	holdsReferences,
	isMadeAtEachCall,
	outlineOf,
	referencesIn,
	relationOf,
	type Field
} from './field.ts';
import { fileFieldsOf, fileIn } from './file.ts';
import { readIssues } from './check.ts';
import { entriesChange, holdsEntries, pairsOf, type EntriesChange } from './entries.ts';
import { textsOf, type TextsOf } from './languages.ts';
import { linesOf } from './lines.ts';
import { pathOfPart, pathOf, pathsAt, pathsOf } from './paths.ts';
import {
	fieldsOfPart,
	isPartsChange,
	partsChange,
	partsIn,
	partsOf,
	type Part,
	type PartsChange
} from './part-list.ts';
import { withHeld, withHeldInParts, withOffers } from './offers.ts';
import type { OpenedAfter } from './opens.ts';
import type { FieldOf, Label, RecordOf, RecordSchema } from './record.ts';
import { checkCarries, type Carries, type Command, type Right } from './right.ts';
import {
	inPlaceOf,
	plainSecret,
	secretIn,
	secretsIn,
	type SecretBox,
	type SecretField
} from './secret.ts';
import { changeBetween, idsIn, listChangedBy, type ListChange } from './reference-list.ts';
import type { Shape } from './shape.ts';
import { slugOf } from './texts.ts';
import type { Noun } from './words.ts';
import { wordsOf } from './words.ts';

export const NewId = { _tag: 'NewId' } as const;
type NewId = typeof NewId;

export const NewKey = { _tag: 'NewKey' } as const;
type NewKey = typeof NewKey;

export type InputOf<C extends Command> = Omit<C['Type'], '_tag'>;
type InputName<C extends Command> = Extract<Exclude<keyof C['fields'], '_tag'>, string>;
export type RejectionOf<C extends Command> = C['rejects'][number]['Type'];

type ChangeOf<S> = S extends RecordSchema ? Partial<S['Type']> : Record<never, never>;

type FieldWith<S, Value, MayLack> = {
	[F in FieldOf<S>]: RecordOf<S> extends
		{ readonly [K in F]: Value } | (MayLack extends true ? { readonly [K in F]?: Value } : never)
		? F
		: never;
}[FieldOf<S>];

type MayLack<Type, K extends keyof Type> =
	Record<never, never> extends Pick<Type, K> ? true : false;

type GivenFor<C extends Command, S> = {
	readonly [K in InputName<C>]?:
		| NewId
		| NewKey
		| (K extends keyof C['Type'] ? FieldWith<S, C['Type'][K], MayLack<C['Type'], K>> : never);
};

type AskedName<C extends Command, G> = Exclude<InputName<C>, keyof G>;
type GroupIn<T> = [TextsOf<T>] extends [never]
	? T extends SecretField
		? never
		: T extends { readonly fields: Schema.Struct.Fields }
			? T
			: T extends { readonly schema: infer Inner }
				? GroupIn<Inner>
				: T extends { readonly members: readonly [infer Only, ...infer Others] }
					? Others[number] extends Schema.Null | Schema.Undefined
						? GroupIn<Only>
						: never
					: never
	: never;
type GroupName<C extends Command, G> = {
	[K in AskedName<C, G>]: [GroupIn<C['fields'][K]>] extends [never] ? never : K;
}[AskedName<C, G>];
type ValuesOf<C extends Command, K> = Pick<C['Type'], Extract<K, keyof C['Type']>>;
type Grouped<C extends Command, G> = UnionToIntersection<
	NonNullable<ValuesOf<C, GroupName<C, G>>[keyof ValuesOf<C, GroupName<C, G>>]>
>;

type AnyPartsChange = PartsChange<{ readonly id: string }, object>;

type Whole<Values> = {
	[K in keyof Values]: [Extract<Values[K], AnyPartsChange>] extends [never]
		? [Extract<Values[K], EntriesChange>] extends [never]
			? [Extract<Values[K], ListChange>] extends [never]
				? [Extract<Values[K], SecretBox>] extends [never]
					? Values[K]
					: Exclude<Values[K], SecretBox> | string
				: Exclude<Values[K], ListChange> | readonly string[]
			: Exclude<Values[K], EntriesChange> | EntriesChange['set']
		: Exclude<Values[K], AnyPartsChange> | Extract<Values[K], AnyPartsChange>['added'];
};

export type Asked<C extends Command, G> = Partial<
	Whole<
		ValuesOf<C, Exclude<AskedName<C, G>, GroupName<C, G>>> &
			([GroupName<C, G>] extends [never] ? unknown : Grouped<C, G>)
	>
>;
type AskedField<C extends Command, G> = Extract<keyof Asked<C, G>, string>;
type PathIn<Fields> = {
	[F in keyof Fields]: `${F & string}.${keyof TextsOf<Fields[F]> & string}`;
}[keyof Fields];
type AskedText<C extends Command, G> =
	| PathIn<Pick<C['fields'], AskedName<C, G>>>
	| {
			[K in GroupName<C, G>]: GroupIn<C['fields'][K]> extends { readonly fields: infer Fields }
				? PathIn<Fields>
				: never;
	  }[GroupName<C, G>];

interface Rejected {
	readonly _tag: string;
}

export interface About {
	readonly label: (field: string, id: string) => string;
	readonly now: number;
	readonly shown: (field: string, value: unknown) => string;
}

type Details<Rejection> = Exclude<keyof Rejection, '_tag' | keyof Cause.YieldableError>;

interface Refusal<Rejection, Input extends string, S, Typed, Given> {
	readonly at?: readonly Input[] | { at(rejection: Rejection): readonly Input[] }['at'];
	readonly text: { text(rejection: Rejection, about: About): string }['text'];
	readonly each?: { each(rejection: Rejection): readonly Rejection[] }['each'];
	readonly current?: { current(rejection: Rejection): ChangeOf<S> | null | undefined }['current'];
	readonly foreseen?: [Details<Rejection>] extends [never]
		? { foreseen(typed: Typed): boolean }['foreseen']
		: never;
	readonly sendAgain?: { sendAgain(rejection: Rejection): Partial<Given> }['sendAgain'];
}

export interface AnyRefusal {
	readonly at?: readonly string[] | ((rejection: never) => readonly string[]);
	readonly text: (rejection: never, about: About) => string;
	readonly each?: ((rejection: never) => readonly object[]) | undefined;
	readonly current?: ((rejection: never) => object | null | undefined) | undefined;
	readonly foreseen?: ((typed: never) => boolean) | undefined;
	readonly sendAgain?: ((rejection: never) => object) | undefined;
}

export interface During<Reason> {
	readonly from?: number;
	readonly until?: number;
	readonly early?: Reason;
}

type Suggestions<Typed> = {
	readonly [Input in keyof Typed]?: { suggest(typed: Typed): Typed[Input] | undefined }['suggest'];
};

type ReplyOf<C extends Command> = C['reply'] extends Schema.Constraint ? C['reply']['Type'] : void;
type KeyIn<G> = NewKey extends G[keyof G] ? string : undefined;
type SavedOf<S> = S extends RecordSchema ? RecordOf<S> : { readonly id: string };

export interface AnswerShown {
	readonly title?: string;
	readonly text?: string;
	readonly values: Readonly<Record<string, string>>;
}

export const Download = Schema.Struct({ href: Schema.String, name: Schema.String });
export type Download = typeof Download.Type;

type Undoes<U extends Command> = [InputName<U>] extends [UnionToIntersection<InputName<U>>]
	? unknown
	: Mistake<`${U['tag']} takes more than an id, so nobody can undo with it. Name a command that takes only the id of the record`>;

interface ActionOptions<
	C extends Command,
	R extends Right,
	S extends RecordSchema | undefined,
	G,
	B extends Rejected,
	M extends boolean,
	U extends Command
> {
	readonly command: C;
	readonly right: R & Carries<C, R>;
	readonly title: string;
	readonly submit?: string;
	readonly dismiss?: string;
	readonly danger?: boolean;
	readonly on?: S;
	readonly many?: M;
	readonly titleOfMany?: (count: number) => string;
	readonly given?: G & { readonly [K in Exclude<keyof G, InputName<C>>]: never };
	readonly shows?: ReadonlyArray<FieldOf<S>>;
	readonly sections?: Readonly<Record<string, ReadonlyArray<AskedField<C, G>>>>;
	readonly shape?: Shape | 'auto';
	readonly suggests?: Suggestions<Asked<C, G>>;
	readonly when?: {
		readonly [F in FieldOf<S>]?: ReadonlyArray<RecordOf<S>[F & keyof RecordOf<S>]>;
	};
	readonly during?: { during(record: RecordOf<S>): During<B> }['during'];
	readonly blockedBy?: { blockedBy(record: RecordOf<S>): B | undefined }['blockedBy'];
	readonly sets?: ChangeOf<S>;
	readonly removes?: boolean;
	readonly archives?: boolean;
	readonly restores?: boolean;
	readonly saves?: { saves(reply: ReplyOf<C>): SavedOf<S> | null }['saves'];
	readonly done?: string;
	readonly tells?: { tells(reply: ReplyOf<C>): string }['tells'];
	readonly answer?: { answer(reply: ReplyOf<C>, key: KeyIn<G>): AnswerShown }['answer'];
	readonly downloads?: { downloads(reply: ReplyOf<C>): Download }['downloads'];
	readonly opens?: { opens(reply: ReplyOf<C>): OpenedAfter | undefined }['opens'];
	readonly text?: { text(record: RecordOf<S>, label: Label<S>): string }['text'];
	readonly undoneBy?: U & Undoes<U>;
	readonly refusals?: {
		readonly [Tag in C['rejects'][number]['Type']['_tag']]?: Refusal<
			Extract<RejectionOf<C>, { readonly _tag: Tag }>,
			AskedField<C, G> | AskedText<C, G>,
			S,
			Asked<C, G>,
			ValuesOf<C, keyof G>
		>;
	};
}

type Asking<C extends Command, G> =
	| { readonly ask?: true }
	| ([AskedName<C, G>] extends [never]
			? {
					readonly ask: false;
					readonly danger?: false;
					readonly text?: never;
					readonly answer?: never;
				}
			: never);

export interface AnyAction {
	readonly kind: 'Action';
	readonly actionName: string;
	readonly command: Command;
	readonly right: Right;
	readonly title: string;
	readonly submit: string | undefined;
	readonly dismiss: string;
	readonly danger: boolean;
	readonly ask: boolean;
	readonly on: RecordSchema | undefined;
	readonly many: boolean;
	readonly titleOfMany: ((count: number) => string) | undefined;
	readonly given: { readonly [input in string]?: string | NewId | NewKey };
	readonly shows: readonly string[];
	readonly sections: Readonly<Record<string, readonly string[]>>;
	readonly shape: Shape | 'auto' | undefined;
	readonly suggests: { readonly [input in string]?: string | ((typed: never) => unknown) };
	readonly when: { readonly [field in string]?: readonly unknown[] };
	readonly during: ((record: never) => During<Rejected>) | undefined;
	readonly blockedBy: ((record: never) => Rejected | undefined) | undefined;
	readonly sets: object;
	readonly removes: boolean;
	readonly archives: boolean;
	readonly restores: boolean;
	readonly saves: ((reply: never, sent: never) => { readonly id: string } | null) | undefined;
	readonly done: string | undefined;
	readonly tells: ((reply: never) => string) | undefined;
	readonly answer: ((reply: never, key: never) => AnswerShown) | undefined;
	readonly downloads: ((reply: never) => Download) | undefined;
	readonly opens: ((reply: never) => OpenedAfter | undefined) | undefined;
	readonly gives?: 'text' | 'file';
	readonly undoneBy: Command | undefined;
	readonly changed?: (reply: never) => readonly string[] | undefined;
	readonly text: ((record: never, label: never) => string) | undefined;
	readonly refusals: { readonly [tag in string]?: AnyRefusal };
}

export interface ActionClass<
	Name extends string,
	C extends Command,
	R extends Right,
	S extends RecordSchema | undefined,
	G extends AnyAction['given'],
	B extends Rejected,
	M extends boolean = false
> extends AnyAction {
	new (_: never): object;
	readonly actionName: Name;
	readonly command: C;
	readonly right: R;
	readonly on: S;
	readonly many: M;
	readonly given: G;
	readonly during: ((record: RecordOf<S>) => During<B>) | undefined;
	readonly blockedBy: ((record: RecordOf<S>) => B | undefined) | undefined;
	readonly sets: ChangeOf<S>;
	readonly text: ((record: RecordOf<S>, label: Label<S>) => string) | undefined;
}

export const Action = <
	const Name extends string,
	C extends Command,
	R extends Right = never,
	S extends RecordSchema | undefined = undefined,
	const G extends GivenFor<C, S> = Record<never, never>,
	B extends RejectionOf<C> = never,
	const M extends boolean = false,
	U extends Command = never
>(
	actionName: Name,
	options: ActionOptions<C, R, S, G, B, M, U> & Asking<C, G>
): ActionClass<Name, C, R, S, G, B, M> => {
	const putsAway = options.archives && options.on && 'archived' in options.on.fields;
	const action = declare({
		kind: 'Action' as const,
		actionName,
		command: options.command,
		right: options.right,
		title: options.title,
		submit: options.submit,
		dismiss: options.dismiss ?? 'Cancel',
		danger: options.danger ?? false,
		ask: options.ask ?? !(options.restores && !needsQuestion(options)),
		on: options.on as S,
		many: (options.many ?? false) as M,
		titleOfMany: options.titleOfMany,
		given: (options.given ?? {}) as G,
		shows: options.shows ?? [],
		sections: options.sections ?? {},
		shape: options.shape,
		suggests: (options.suggests ?? {}) as AnyAction['suggests'],
		when: {
			...(putsAway && { archived: [false] }),
			...options.when,
			...(options.restores && { archived: [true] })
		},
		during: options.during,
		blockedBy: options.blockedBy,
		sets: {
			...(putsAway && { archived: true }),
			...options.sets,
			...(options.restores && { archived: false })
		} as ChangeOf<S>,
		removes: options.removes ?? false,
		archives: options.archives ?? false,
		restores: options.restores ?? false,
		saves: options.saves,
		done: options.done,
		tells: options.tells,
		answer: options.answer,
		downloads: options.downloads,
		opens: options.opens,
		text: options.text,
		undoneBy: options.undoneBy as Command | undefined,
		refusals: (options.refusals ?? {}) as AnyAction['refusals']
	});
	checkCarries(action.command, action.right);
	if (CHECKED) checkAction(action);
	return action;
};

const withNumber = (title: string, { one, other }: Noun, count: number | null, named = false) => {
	const [first = '', ...others] = title.split(' ');
	const rest = ` ${others.join(' ')} `;
	const isNamed = rest.toLowerCase().startsWith(` ${one.toLowerCase()} `);
	if (named && !isNamed) return title;
	const records =
		count === null ? other : `${count.toLocaleString('en')} ${count === 1 ? one : other}`;
	return `${first} ${records} ${rest.slice(isNamed ? one.length + 2 : 1)}`.trim();
};

const numbered = (title: string, { titleOfMany }: AnyAction, noun: Noun, count: number | null) =>
	count !== null && titleOfMany
		? titleOfMany(count)
		: withNumber(title, noun, count, titleOfMany !== undefined);

export const titleOfMany = (action: AnyAction, noun: Noun, count: number | null) =>
	numbered(action.title, action, noun, count);

export const submitOf = ({ submit, title }: Pick<AnyAction, 'submit' | 'title'>) => submit ?? title;

export const submitOfMany = (action: AnyAction, noun: Noun, count: number | null) =>
	numbered(submitOf(action), action, noun, count);

export const dismissOfMany = ({ dismiss }: AnyAction, noun: Noun, count: number | null) =>
	count === 1 ? dismiss : withNumber(dismiss, noun, count, true);

interface Holding extends Schema.Constraint {
	readonly fields?: Schema.Struct.Fields;
	readonly schema?: Schema.Constraint;
	readonly members?: readonly Schema.Constraint[];
}

const groupIn = (holding: Holding): Schema.Struct.Fields | undefined => {
	if (textsOf(holding).length > 0 || listChangedBy(holding)) return undefined;
	if (fileIn(holding) || secretIn(holding)) return undefined;
	const { fields, schema, members = [] } = holding;
	const [only, ...others] = schema ? [schema] : members.filter(({ ast }) => !isEmpty(ast));
	return fields ?? (only && others.length === 0 ? groupIn(only) : undefined);
};

const askedOf = ({ command, given }: Pick<AnyAction, 'command' | 'given'>) =>
	Object.entries(command.fields).filter(([name]) => name !== '_tag' && !(name in given));

export const askedFields = memoize((action: AnyAction) =>
	askedOf(action).flatMap(([id, schema]) => Object.entries(groupIn(schema) ?? { [id]: schema }))
);

const needsQuestion = ({
	command,
	given = {},
	danger,
	text,
	answer
}: Pick<AnyAction, 'command'> & Partial<Pick<AnyAction, 'given' | 'danger' | 'text' | 'answer'>>) =>
	askedOf({ command, given })[0]?.[0] ?? (danger ? 'danger' : text ? 'text' : answer && 'answer');

const ANY_NAME = Symbol();

const holdsWithin = (
	ast: SchemaAST.AST,
	isSought: (type: SchemaAST.AST, name?: PropertyKey) => boolean,
	seen = new Set<SchemaAST.AST>()
): boolean => {
	if (seen.has(ast)) return false;
	seen.add(ast);
	const within = (type: SchemaAST.AST, name?: PropertyKey) =>
		isSought(type, name) || holdsWithin(type, isSought, seen);
	const among = (types: readonly SchemaAST.AST[]) => types.some((type) => within(type));
	if (SchemaAST.isSuspend(ast)) return within(ast.thunk());
	if (SchemaAST.isUnion(ast)) return among(ast.types);
	if (SchemaAST.isArrays(ast)) return among([...ast.elements, ...ast.rest]);
	if (SchemaAST.isDeclaration(ast)) return among(ast.typeParameters);
	if (!SchemaAST.isObjects(ast)) return false;
	return (
		ast.indexSignatures.some(({ type }) => within(type, ANY_NAME)) ||
		ast.propertySignatures.some(({ type, name }) => within(type, name))
	);
};

const partsTakenBy = (schema: Schema.Constraint) => partsIn(listChangedBy(schema) ?? schema);

const holdsSeveral = (schema: Schema.Constraint) =>
	partsTakenBy(schema) !== undefined ||
	holdsEntries(listChangedBy(schema) ?? schema) ||
	linesOf(schema) !== undefined;

const holdsOwnNames = (schema: Schema.Constraint) =>
	holdsSeveral(schema) || fileIn(schema) !== undefined || secretIn(schema) !== undefined;

const inputsIn = ({ fields }: Command) =>
	Object.entries(fields).flatMap(([id, schema]) =>
		Object.entries(groupIn(schema) ?? { [id]: schema })
	);

export const inputNamesOf = (command: Command): readonly string[] =>
	inputsIn(command).map(([id]) => id);

export const takesUnread = ({ fields }: Command, name: string) =>
	Object.entries(fields).some(([id, schema]) => {
		const group = groupIn(schema);
		return (
			(group && id === name) ||
			Object.values(group ?? { schema }).some(
				(each) =>
					!holdsOwnNames(each) &&
					holdsWithin(Schema.toType(each).ast, (_, found) => found === name || found === ANY_NAME)
			)
		);
	});

export const inputValuesOf = (
	{ fields }: Command,
	input: object
): ReadonlyArray<readonly [string, unknown]> =>
	Object.entries(input).flatMap(([id, value]) => {
		const schema = fields[id];
		return schema && groupIn(schema) ? Object.entries(value ?? {}) : [[id, value] as const];
	});

const schemasOf = (id: string, schema: Schema.Constraint, record: RecordSchema) =>
	[listChangedBy(schema) ?? schema, record.fields[id]].filter((found) => found !== undefined);

export interface Relation {
	readonly field: string;
	readonly input: string;
	readonly inner: string | undefined;
	readonly relation: () => RecordSchema;
	readonly isList: boolean;
}

const relationsWithin = (list: string, schema: Schema.Constraint): readonly Relation[] => {
	const parts = partsIn(schema);
	return Object.entries(parts ? fieldsOfPart(parts) : {}).flatMap(([inner, each]) => {
		const relation = relationOf(each);
		return relation
			? [{ field: pathOf(list, inner), input: list, inner, relation, isList: false }]
			: [];
	});
};

export const relationsIn = (command: Command, record: RecordSchema): readonly Relation[] =>
	inputsIn(command).flatMap(([field, schema]) => {
		if (partsTakenBy(schema)) return relationsWithin(field, listChangedBy(schema) ?? schema);
		const schemas = schemasOf(field, schema, record);
		const relation = relationOf(...schemas);
		return relation
			? [{ field, input: field, inner: undefined, relation, isList: schemas.some(isList) }]
			: [];
	});

export const relationsOf = ({ fields }: RecordSchema): readonly Relation[] =>
	Object.entries(fields).flatMap(([field, schema]) => {
		const relation = relationOf(schema);
		return relation
			? [{ field, input: field, inner: undefined, relation, isList: holdsReferences(schema) }]
			: relationsWithin(field, schema);
	});

interface Referred {
	readonly path: string;
	readonly id: string;
	readonly part?: string;
}

export const referredIn = (
	{ input, inner, isList }: Pick<Relation, 'input' | 'inner' | 'isList'>,
	value: unknown
): readonly Referred[] => {
	if (inner === undefined)
		return (isList ? idsIn(value) : [String(value ?? '')])
			.filter((id) => id !== '')
			.map((id) => ({ path: input, id }));
	const held: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
		...(isPartsChange(value) ? value.added : partsOf(value)).map(
			(part: Part) => [part.id, part] as const
		),
		...(isPartsChange(value) ? Object.entries(value.changed) : [])
	];
	return held.flatMap(([part, fields]) => {
		const id = fields[inner];
		const path = pathOf(pathOfPart(input, part), inner);
		return typeof id === 'string' && id !== '' ? [{ part, path, id }] : [];
	});
};

export const heldTakenIn = (command: Command) =>
	inputsIn(command)
		.filter(([, schema]) => holdsSeveral(schema))
		.map(([field, schema]) => ({ field, isParts: partsTakenBy(schema) !== undefined }))[0];

export const fileTakenIn = (command: Command) =>
	inputsIn(command).find(
		([, schema]) =>
			fileIn(schema) ??
			holdsWithin(Schema.toType(schema).ast, ({ annotations }) => annotations?.file !== undefined)
	)?.[0];

export const secretInputsOf = (command: Command) =>
	inputsIn(command).flatMap(([field, schema]) => {
		const secret = secretIn(schema);
		return secret ? [[field, secret] as const] : [];
	});

export const secretTakenIn = (command: Command) =>
	inputsIn(command)
		.map(([field, schema]) => ({
			field,
			isWhole: secretIn(schema) !== undefined,
			isWithin: holdsWithin(
				Schema.toType(schema).ast,
				({ annotations }) => annotations?.secret !== undefined
			)
		}))
		.find(({ isWhole, isWithin }) => isWhole || isWithin);

export const filesAskedIn = (action: AnyAction) =>
	askedFields(action).flatMap(([id, schema]) =>
		fileFieldsOf({ [id]: listChangedBy(schema) ?? schema })
	);

export const strayReferenceIn = (command: Command, record: RecordSchema) => {
	const references = referencesIn(record);
	const [stray] = inputsIn(command).flatMap(([id, schema]) => {
		if (holdsOwnNames(schema) || relationOf(...schemasOf(id, schema, record))) return [];
		const isStray = holdsWithin(
			Schema.toType(schema).ast,
			(type, name) => references.includes(String(name)) || !!relationOf(Schema.make(type))
		);
		return isStray ? [id] : [];
	});
	return stray;
};

export const wholeListIn = (command: Command, { fields }: RecordSchema) =>
	inputsIn(command).find(([id, schema]) => {
		const held = fields[id];
		return held && holdsReferences(held) && !listChangedBy(schema);
	})?.[0];

export const strayTextIn = (command: Command, { fields }: RecordSchema) =>
	inputsIn(command).find(
		([id, schema]) =>
			textsOf(fields[id]).length > 0 &&
			(textsOf(schema).length === 0 || (acceptsNull(schema) && !linesOf(schema)))
	)?.[0];

export const inputOutlinesOf = (action: AnyAction, record: RecordSchema) =>
	askedFields(action).map(([id, schema]) =>
		withOffers(record, outlineOf(id, ...schemasOf(id, schema, record)))
	);

const checkMany = ({ actionName, on, many, given, titleOfMany, downloads, opens }: AnyAction) => {
	if (!many && titleOfMany)
		refuse(`${actionName} has titleOfMany and runs on one record. Add many: true, or remove it`);
	if (many && !on)
		refuse(`${actionName} runs on many records, so name the schema of these records with on`);
	if (many && (downloads || Object.values(given).includes(NewKey)))
		refuse(`${actionName} runs on many records, and nobody would see the key or file of each`);
	if (many && opens)
		refuse(
			`${actionName} runs on many records, and a person can stand on one page alone. Leave opens out`
		);
};

const checkRestores = ({ actionName, on, restores, archives, removes }: AnyAction) => {
	if (!restores) return;
	if (!on || !('archived' in on.fields))
		refuse(
			`${actionName} restores a record, so name the schema of a record that can be archived with on`
		);
	if (archives || removes)
		refuse(`${actionName} restores a record, so leave ${archives ? 'archives' : 'removes'} out`);
};

const checkSecret = (action: AnyAction) => {
	const { actionName, command, given } = action;
	const filled = Object.keys(given).find((input) => secretIn(command.fields[input]));
	if (filled !== undefined)
		refuse(
			`${actionName} fills ${filled} with given, and it takes a secret, which the page does not have. Let the person type it`
		);
	const secret = action.many ? secretTakenIn(command) : undefined;
	if (secret)
		refuse(
			`The input ${secret.field} of ${actionName} takes a secret, and a run keeps what a person typed for 7 days. Leave many out`
		);
};

const checked = new WeakSet<AnyAction>();

export const checkAction = (action: AnyAction) => {
	if (checked.has(action)) return;
	const { command, on, given, answer, tells, opens } = action;
	checkMany(action);
	checkRestores(action);
	checkSecret(action);
	const reason = action.ask ? undefined : needsQuestion(action);
	if (reason) refuse(`${action.actionName} has ask: false, and ${reason} needs a question`);
	if (!answer && Object.values(given).includes(NewKey))
		refuse(`${command.tag} gets a new key that nobody would see. Show it with answer`);
	if (answer && tells)
		refuse(
			`${command.tag} has answer and tells, and only answer would be shown. Keep one of the two`
		);
	if (answer && opens)
		refuse(
			`${command.tag} has answer and opens, and the page would change before anybody has read the answer. Keep one of the two`
		);
	const inputs = askedFields(action);
	const twice = repeatedIn(inputs.map(([id]) => id));
	if (twice) refuse(`Two inputs of ${command.tag} are named ${twice}`);
	for (const [id, schema] of inputs) {
		const mistake = defaultMistake(schema);
		if (mistake) refuse(`The input ${id} of ${command.tag} ${mistake}`);
	}
	const [made] = inputs.flatMap(([id, schema]) => (isMadeAtEachCall(schema) ? [id] : []));
	if (made)
		refuse(
			`The input ${made} of ${command.tag} has a default that is made at each call, and a form would send it empty. Use Effect.succeed for a fixed value, or Schema.optionalKey and make the value in decide`
		);
	const [needed] = inputs.flatMap(([id, schema]) =>
		action.many && (partsTakenBy(schema) || fileIn(schema)) && !SchemaAST.isOptional(schema.ast)
			? [id]
			: []
	);
	if (needed)
		refuse(
			`The input ${needed} of ${command.tag} holds parts or a file, and a form for many records does not ask for them. Make it with Admin.changesOf or Schema.optionalKey, so that the form may leave it out`
		);
	const [whole] = inputs.flatMap(([id, schema]) => {
		const isStored = textsOf(on?.fields[id]).length > 0;
		const isWhole = textsOf(schema).some(({ schema }) => !SchemaAST.isOptional(schema.ast));
		return isStored && isWhole ? [id] : [];
	});
	const [every, one] =
		on && whole && linesOf(on.fields[whole] ?? Schema.Never)
			? ['with every line', 'of one line']
			: ['in every language', 'in one language'];
	if (whole)
		refuse(
			`${command.tag} takes ${whole} ${every} at once, so a change ${one} would overwrite the others. Make its inputs with Admin.changesOf`
		);
	checked.add(action);
};

export interface Input extends Field {
	readonly mayBeLeftOut: boolean;
	readonly group: { readonly id: string; readonly mayBeLeftOut: boolean } | undefined;
	readonly texts: readonly Input[];
}

const isMadeOnSave = (schema: Schema.Constraint | undefined) =>
	schema !== undefined && isMadeAtEachCall(schema);

const describeInputs = (action: AnyAction, record: RecordSchema): readonly Input[] => {
	const input = (
		id: string,
		schema: Schema.Constraint,
		mayLack: boolean,
		group?: Input['group']
	): Input => {
		const asked = withOffers(record, fieldOf(id, ...schemasOf(id, schema, record)));
		const mayBeLeftOut = SchemaAST.isOptional(schema.ast);
		const isOptional = ({ optional, initial }: Field) =>
			optional || (mayLack && initial === undefined);
		return {
			...asked,
			isStored: action.on !== undefined && id in record.fields,
			madeOnSave: action.on === undefined && mayLack && isMadeOnSave(record.fields[id]),
			optional: isOptional(asked),
			mayBeLeftOut,
			group,
			texts: asked.texts.map((text) => ({
				...text,
				optional: linesOf(asked.schema) ? text.optional : isOptional(text),
				nullable: text.nullable || mayLack,
				mayBeLeftOut: SchemaAST.isOptional(text.schema.ast),
				group: group ?? (mayBeLeftOut ? { id, mayBeLeftOut } : undefined),
				texts: []
			}))
		};
	};
	return askedOf(action).flatMap(([id, schema]) => {
		const group = groupIn(schema);
		const mayBeLeftOut = SchemaAST.isOptional(schema.ast);
		if (!group) return [input(id, schema, mayBeLeftOut)];
		const mayLack = mayBeLeftOut || acceptsNull(schema);
		return Object.entries(group).map(([inner, field]) =>
			input(
				inner,
				field,
				mayLack || SchemaAST.isOptional((record.fields[inner] ?? field).ast),
				mayLack ? { id, mayBeLeftOut } : undefined
			)
		);
	});
};

const described = new WeakMap<AnyAction, WeakMap<RecordSchema, readonly Input[]>>();

export const inputsOf = (action: AnyAction, record: RecordSchema): readonly Input[] => {
	const known = described.get(action) ?? new WeakMap<RecordSchema, readonly Input[]>();
	const inputs = known.get(record) ?? describeInputs(action, record);
	described.set(action, known.set(record, inputs));
	return inputs;
};

export const givenFrom = (
	{ given }: AnyAction,
	from: {
		readonly record: object | null | undefined;
		readonly newId: string;
		readonly keyHash?: string | undefined;
	}
) => {
	const record = new Map<string, unknown>(Object.entries(from.record ?? {}));
	return Object.entries(given).flatMap(
		([id, source]): ReadonlyArray<readonly [string, unknown]> => {
			const value =
				typeof source === 'string'
					? record.get(source)
					: source?._tag === 'NewKey'
						? from.keyHash
						: from.newId;
			return value === undefined ? [] : [[id, value]];
		}
	);
};

export const changeIn = (schema: Schema.Constraint, before: unknown, after: unknown) => {
	if (partsTakenBy(schema)) return partsChange(partsOf(before), partsOf(after));
	return holdsEntries(listChangedBy(schema) ?? schema)
		? entriesChange(pairsOf(before), pairsOf(after))
		: changeBetween(before, after);
};

const typedFor =
	(typed: object, stored: Readonly<Record<string, unknown>> = {}, record?: RecordSchema) =>
	(fields: Schema.Struct.Fields) =>
		Object.fromEntries(
			Object.entries(typed).flatMap(([id, value]) => {
				const schema = fields[id];
				if (!schema) return [];
				if (!listChangedBy(schema)) return [[id, value]];
				const change = changeIn(schema, stored[id], value);
				const isParts = record && isPartsChange(change);
				return [[id, isParts ? withHeldInParts(record, id, change, stored[id]) : change]];
			})
		);

const checkedBy = (
	fields: Schema.Struct.Fields,
	input: object
): Result.Result<object, Schema.SchemaError> =>
	Schema.decodeUnknownResult(Schema.toType(Schema.Struct(fields)))(input, { errors: 'all' });

const holdsSecret = (fields: Schema.Struct.Fields) =>
	Object.values(fields).some((schema) => {
		const group = groupIn(schema);
		return secretIn(schema) ?? (group && secretsIn(group).length > 0);
	});

const typedSecrets = (fields: Schema.Struct.Fields): Schema.Struct.Fields =>
	Object.fromEntries(
		Object.entries(fields).map(([id, schema]) => {
			const secret = secretIn(schema);
			const group = groupIn(schema);
			if (secret) return [id, inPlaceOf(schema, secret.value)];
			return [id, group ? inPlaceOf(schema, Schema.Struct(typedSecrets(group))) : schema];
		})
	);

const withBoxes = (
	fields: Schema.Struct.Fields,
	input: object,
	box: (schema: Schema.Constraint, value: string) => object
): object =>
	Object.fromEntries(
		Object.entries(input).map(([id, value]) => {
			const schema = fields[id] ?? Schema.Never;
			const group = groupIn(schema);
			if (secretIn(schema) && typeof value === 'string') return [id, box(schema, value)];
			return [id, group && value ? withBoxes(group, value as object, box) : value];
		})
	);

const sealedBy = (
	fields: Schema.Struct.Fields,
	input: Readonly<Record<string, unknown>>,
	on: RecordSchema | undefined
) => {
	const [held] = on ? secretsIn(on.fields) : [];
	const { of } = secretIn(held === undefined ? undefined : on?.fields[held]) ?? {};
	return Result.map(checkedBy(typedSecrets(fields), input), (typed) =>
		withBoxes(fields, typed, (schema, value) =>
			plainSecret(of ?? secretIn(schema)?.of ?? '', String(input['id']), value)
		)
	);
};

export const inputOf = <A extends AnyAction>(
	action: A,
	from: {
		readonly record: RecordOf<A['on']>;
		readonly typed: Asked<A['command'], A['given']>;
		readonly newId: string;
		readonly keyHash?: string | undefined;
	}
) => {
	const stored: Readonly<Record<string, unknown>> = { ...from.record };
	const { on } = action;
	const typed = on ? withHeld(on, { ...from.typed }, stored) : from.typed;
	const typedIn = typedFor(typed, stored, on);
	const entries: ReadonlyArray<readonly [string, unknown]> = [
		...askedOf(action).flatMap(([id, schema]): ReadonlyArray<readonly [string, unknown]> => {
			const group = groupIn(schema);
			if (!group) return Object.entries(typedIn({ [id]: schema }));
			const typed = typedIn(group);
			if (Object.keys(typed).length > 0) return [[id, typed]];
			if (SchemaAST.isOptional(schema.ast)) return [];
			return [[id, acceptsNull(schema) ? null : typed]];
		}),
		...givenFrom(action, from)
	];
	const fields = Struct.omit(action.command.fields, ['_tag']);
	const input = Object.fromEntries(entries);
	return (
		holdsSecret(fields) ? sealedBy(fields, input, on) : checkedBy(fields, input)
	) as Result.Result<InputOf<A['command']>, Schema.SchemaError>;
};

export const inputOfMany = (action: AnyAction, typed: Readonly<Record<string, unknown>>) => {
	const fields = Object.fromEntries(askedFields(action));
	return checkedBy(fields, typedFor(typed)(fields));
};

export const inputAgain = (action: AnyAction, input: Schema.Json) =>
	Schema.decodeUnknownResult(
		Schema.toCodecJson(
			Schema.Struct(Object.fromEntries(askedOf(action)))
		) as unknown as Schema.Codec<object>
	)(input);

const placeIn = (schema: Schema.Constraint, value: unknown, steps: readonly string[]) => {
	if (!isPartsChange(value)) return { schema, value, steps };
	const [how, step, ...within] = steps;
	const id = how === 'added' ? value.added[Number(step)]?.id : how === 'changed' ? step : undefined;
	const list = listChangedBy(schema) ?? schema;
	return id === undefined
		? { schema: list, value: [], steps: [] }
		: { schema: list, value: [{ id }], steps: ['0', ...within] };
};

export const refusedInputs = (
	action: AnyAction,
	{ issue }: Schema.SchemaError,
	typed: object = {},
	record: object | null = null
) => {
	const asked = new Map(askedOf(action));
	const typedIn = typedFor(typed, { ...record });
	const refused = readIssues(issue).issues.flatMap(({ path = [], message }) => {
		const [id = '', ...within] = path.map((step) =>
			String(typeof step === 'object' ? step.key : step)
		);
		const schema = asked.get(id);
		const group = schema && groupIn(schema);
		const [field = '', ...inner] = group ? within : [id, ...within];
		const fields = group ?? (schema ? { [id]: schema } : {});
		const values: Readonly<Record<string, unknown>> = typedIn(fields);
		const refused = field in fields ? [field] : Object.keys(fields);
		return refused
			.flatMap((each) => {
				const place = placeIn(fields[each] ?? Schema.Never, values[each], inner);
				return pathsAt({ [each]: place.schema }, [each, ...place.steps], { [each]: place.value });
			})
			.map((input) => ({ input, message: message || undefined }));
	});
	return refused.filter(
		({ input }, index) => refused.findIndex((each) => each.input === input) === index
	);
};

const refusedAt = (action: AnyAction, rejection: Rejected) => {
	const at = action.refusals[rejection._tag]?.at ?? [];
	const fields = Object.fromEntries(askedFields(action));
	return (typeof at === 'function' ? at(rejection as never) : at).flatMap((input) =>
		pathsOf(input, fields[input])
	);
};

export const refusalText = (action: AnyAction, rejection: Rejected, about: Partial<About> = {}) => {
	const { label = (_, id) => id, now = Date.now(), shown = (_, value) => String(value) } = about;
	const text = action.refusals[rejection._tag]?.text(rejection as never, { label, now, shown });
	return { at: refusedAt(action, rejection), text: text ?? wordsOf(rejection._tag) };
};

export const problemsOf = (action: AnyAction, rejection: Rejected, about: Partial<About>) => {
	const each = action.refusals[rejection._tag]?.each?.(rejection as never) as
		readonly Rejected[] | undefined;
	return (each ?? [rejection]).map((one) => ({
		at: refusedAt(action, one),
		by: (one as { readonly changes?: ReadonlyArray<{ readonly by?: string }> }).changes?.[0]?.by,
		text: () => refusalText(action, one, about).text
	}));
};

export const currentAfter = (action: AnyAction, rejection: Rejected) =>
	action.refusals[rejection._tag]?.current?.(rejection as never);

export const sentAgainAfter = (action: AnyAction, rejection: Rejected) =>
	action.refusals[rejection._tag]?.sendAgain?.(rejection as never);

export const foreseenIn = (action: AnyAction, typed: object) =>
	Object.entries(action.refusals)
		.filter(([, refusal]) => refusal?.foreseen?.(typed as never))
		.map(([_tag]) => refusalText(action, { _tag }));

const wordsIn = (value: unknown): string => {
	if (typeof value === 'string') return value;
	const texts = typeof value === 'object' && value !== null ? Object.values(value) : [];
	return texts.map(wordsIn).find((text) => text.trim() !== '') ?? '';
};

export const suggestedFor = (
	action: AnyAction,
	input: string,
	typed: Readonly<Record<string, unknown>>,
	{ from, isStored, maxLength }: Pick<Field, 'from' | 'isStored' | 'maxLength'>
) => {
	const suggest = action.suggests[input];
	if (suggest) return typeof suggest === 'function' ? suggest(typed as never) : undefined;
	return from === undefined || isStored ? undefined : slugOf(wordsIn(typed[from]), maxLength);
};
