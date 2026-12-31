import type * as Schema from 'effect/Schema';
import {
	acceptsNull,
	everyValueOf,
	fieldOf,
	fileIn,
	holdsReferences,
	partsIn,
	refuse,
	relationOf,
	withArticle,
	wordsOf,
	type FieldOf,
	type RecordSchema,
	type TargetOf
} from '#repo/core/internal';
import { ownIn } from './offers.ts';

export type PathFits<S extends RecordSchema, F, Path> = Path extends `${infer R}.${infer Other}`
	? R extends FieldOf<S>
		? [Extract<TargetOf<S['fields'][R]>, RecordSchema>] extends [infer Target extends RecordSchema]
			? [Target] extends [never]
				? never
				: RecordSchema extends Target
					? Path
					: Other extends keyof Target['Type']
						? [Target['Type'][Other]] extends [S['Type'][F & keyof S['Type']]]
							? Path
							: never
						: never
			: never
		: never
	: never;

type Suggesting<S extends RecordSchema, F> = {
	suggest(typed: Partial<S['Type']>): S['Type'][F & keyof S['Type']] | undefined;
}['suggest'];

type FittingIn<Target extends RecordSchema, Value> = {
	[Other in keyof Target['Type'] & string]-?: [Target['Type'][Other]] extends [Value]
		? Other
		: never;
}[keyof Target['Type'] & string];

type PathsTo<S extends RecordSchema, F> = {
	[R in FieldOf<S>]: [Extract<TargetOf<S['fields'][R]>, RecordSchema>] extends [
		infer Target extends RecordSchema
	]
		? [Target] extends [never]
			? never
			: `${R}.${RecordSchema extends Target ? string : FittingIn<Target, S['Type'][F & keyof S['Type']]>}`
		: never;
}[FieldOf<S>];

export type Suggestable<S extends RecordSchema> = {
	readonly [F in Exclude<FieldOf<S>, 'id'>]?: PathsTo<S, F> | Suggesting<S, F>;
};

export interface Target {
	readonly name: string;
	readonly schema: RecordSchema;
}

export const referenceIn = (path: string) => path.split('.')[0] ?? '';
export const otherIn = (path: string) => path.slice(path.indexOf('.') + 1);

const isUncopied = (schema: Schema.Constraint) =>
	relationOf(schema) !== undefined || fileIn(schema) !== undefined || partsIn(schema) !== undefined;

const measureOf = ({ unit, currency }: ReturnType<typeof fieldOf>) =>
	currency ? `in ${currency}` : unit ? `in ${unit}` : 'without a unit';

export const checkReference = (at: string, { fields }: RecordSchema, path: string) => {
	const [reference = '', other, ...more] = path.split('.');
	const schema = ownIn(fields, reference);
	if (!schema || !relationOf(schema) || holdsReferences(schema))
		refuse(`${at} from ${path}, and ${reference} refers to no single record`);
	if (!other || more.length > 0)
		refuse(`${at} from ${path}. Take one field of the record behind ${reference}`);
};

export type PathWord = 'derives' | 'suggests';

export const checkOpen = (
	word: PathWord,
	name: string,
	field: string,
	path: string,
	access: { readonly [field in string]?: { readonly hidden?: unknown } } = {}
) => {
	if (ownIn(access, otherIn(path))?.hidden)
		refuse(
			`${word} of ${name} has ${field} from ${path}, and ${path} has the rule hidden. The copy would tell its value, so leave one of the two out`
		);
};

export const checkPath = (
	word: PathWord,
	{ name, schema }: Target,
	field: string,
	path: string,
	target: Target
) => {
	const other = otherIn(path);
	const at = `${word} of ${name} has ${field} from ${path}`;
	const [from, to] = [ownIn(target.schema.fields, other), ownIn(schema.fields, field)];
	if (!from) return refuse(`${at}, and ${target.name} has no field ${other}`);
	if (!to || isUncopied(from) || isUncopied(to))
		return refuse(
			`${at}, and a reference, a file or a list of parts cannot be copied. Take a value`
		);
	const [theirs, ours] = [`${other} of ${target.name}`, `${field} of ${name}`];
	const [given, taken] = [fieldOf(other, from), fieldOf(field, to)];
	const kindOf = ({ kind }: typeof given) => withArticle(wordsOf(kind).toLowerCase());
	if (given.kind !== taken.kind)
		refuse(
			`${at}. ${theirs} is ${kindOf(given)}, and ${ours} is ${kindOf(taken)}. Take a field of the same kind`
		);
	if (measureOf(given) !== measureOf(taken))
		refuse(
			`${at}. ${theirs} is ${measureOf(given)}, and ${ours} is ${measureOf(taken)}. Give both the same ${given.currency ? 'currency' : 'unit'}`
		);
	if (acceptsNull(from) && !acceptsNull(to))
		refuse(`${at}. ${theirs} can be empty, and ${ours} cannot. Make ${ours} Schema.NullOr(...)`);
	const known = everyValueOf(to);
	const [strange] = known
		? (everyValueOf(from) ?? []).filter((value) => !known.includes(value))
		: [];
	if (strange !== undefined)
		refuse(
			`${at}. ${theirs} can be ${String(strange)}, and ${ours} has no such value. Give both the same choice`
		);
};
