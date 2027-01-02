import * as Schema from 'effect/Schema';
import {
	acceptsNull,
	emptyValueOf,
	everyValueOf,
	fieldOf,
	fileIn,
	holdsReferences,
	isNeededInUse,
	partsIn,
	refuse,
	relationOf,
	secretIn,
	type Conditions,
	type RecordSchema,
	type Use
} from '#repo/core/internal';
import { ownIn } from './offers.ts';
import { checkReference, referenceIn, type PathFits } from './path.ts';

type IsDeciding<Value> = [Value] extends [never]
	? false
	: [Value] extends [boolean]
		? true
		: [Value] extends [string]
			? string extends Value
				? false
				: true
			: false;

type DecidingIn<S extends RecordSchema> = {
	[F in keyof S['fields'] & keyof S['Type'] & string]: IsDeciding<
		Exclude<S['Type'][F], null>
	> extends true
		? F
		: never;
}[keyof S['fields'] & keyof S['Type'] & string];

export type WhenOn<S extends RecordSchema> = {
	readonly [F in Exclude<keyof S['fields'] & keyof S['Type'] & string, 'id'>]?: {
		readonly while: {
			readonly [D in Exclude<DecidingIn<S>, F>]?: ReadonlyArray<S['Type'][D & keyof S['Type']]>;
		};
		readonly needed?: true;
		readonly else?: S['Type'][F];
	};
};

export type DerivesOn<S extends RecordSchema, De> = {
	readonly [F in keyof De]: PathFits<S, F, De[F]>;
};

interface Rule {
	readonly hidden?: (viewed: never) => unknown;
	readonly readOnly?: (viewed: never) => unknown;
}
export type Access = { readonly [field in string]?: Rule };

const OPTIONS = ['while', 'needed', 'else'];

export const useOf = ({ when = {}, derives = {} }: { readonly [word in keyof Use]?: object }) =>
	({ when, derives }) as Use;

const holdsAnyReference = (schema: Schema.Constraint) =>
	holdsReferences(schema) ||
	Object.values(partsIn(schema)?.part.fields ?? {}).some((field) => relationOf(field));

const followersIn = ({ when, derives }: Use) => Object.keys({ ...when, ...derives });

const followsOf = ({ when, derives }: Use, field: string): readonly string[] => {
	const path = ownIn(derives, field);
	return path ? [referenceIn(path)] : Object.keys(ownIn(when, field)?.while ?? {});
};

const circleIn = (use: Use): readonly string[] | undefined => {
	const from = (path: readonly string[]): readonly string[] | undefined => {
		for (const next of followsOf(use, path.at(-1) ?? '')) {
			if (path.includes(next)) return [...path.slice(path.indexOf(next)), next];
			const found = from([...path, next]);
			if (found) return found;
		}
		return undefined;
	};
	return followersIn(use)
		.map((field) => from([field]))
		.find((found) => found !== undefined);
};

const alwaysEmptied = (schema: Schema.Constraint) => {
	if (secretIn(schema)) return 'a secret';
	if (relationOf(schema)) return 'a reference';
	if (fileIn(schema)) return 'a file';
	return partsIn(schema) ? 'a list of parts' : undefined;
};

const checkElse = (at: string, schema: Schema.Constraint, value: unknown) => {
	const kind = alwaysEmptied(schema);
	if (kind)
		refuse(`${at} with else, and it is ${kind}. Leave else out, and it is empty while out of use`);
	if (!Schema.is(Schema.toType(schema))(value))
		refuse(
			`${at} with else: ${JSON.stringify(value)}, and its schema refuses this value. Take one that a person may enter there`
		);
};

const checkUsed = (at: string, schema: Schema.Constraint, condition: Conditions[string]) => {
	const { needed } = condition;
	const [unknown] = Object.keys(condition).filter((option) => !OPTIONS.includes(option));
	if (unknown !== undefined) refuse(`${at} with ${unknown}. It takes while, needed and else`);
	if (holdsReferences(schema))
		refuse(
			`${at}, a list of references. Emptying it would drop the records that a person may not see, so leave it out`
		);
	if (holdsAnyReference(schema))
		refuse(
			`${at}, a list whose parts refer to other records. Emptying it would drop the records that a person may not see, so leave it out`
		);
	const empty = emptyValueOf(schema);
	if ('else' in condition) checkElse(at, schema, condition.else);
	else if (!Schema.is(Schema.toType(schema))(empty))
		refuse(
			`${at}, and its schema takes no empty value. Make it Schema.NullOr(...)${alwaysEmptied(schema) ? '' : ' or name a value with else'}, so that it can be out of use`
		);
	if (needed && empty === false)
		refuse(
			`${at} with needed, and false is its empty value. Make it Schema.NullOr(Schema.Boolean), so that "No" is an answer`
		);
};

export const ownFieldAt = (
	at: string,
	{ fields }: RecordSchema,
	field: string,
	between: readonly string[]
): Schema.Constraint => {
	const [list = ''] = field.split('.');
	if (field === 'id') refuse(`${at}, the key of the record. Take another field of the record`);
	if (between.includes(field))
		refuse(`${at}, an end of the link. Take another field of the record itself`);
	return (
		ownIn(fields, field) ??
		refuse(
			list !== field && ownIn(fields, list)
				? `${at}, a field of a part. Take a field of the record itself`
				: `${at}, which is no field of the record. Take a field of the record itself`
		)
	);
};

const checkWhen = (
	name: string,
	record: RecordSchema,
	when: Conditions,
	between: readonly string[]
) => {
	for (const [field, condition] of Object.entries(when)) {
		const at = `when of ${name} has ${field}`;
		const schema = ownFieldAt(at, record, field, between);
		checkUsed(at, schema, condition);
		if (!relationOf(schema)) fieldOf(field, schema);
		const deciding = Object.entries(condition.while ?? {});
		if (deciding.length === 0) refuse(`${at} without a condition. Leave it out`);
		for (const [other, among] of deciding) {
			if (secretIn(ownIn(record.fields, other)))
				refuse(
					`${at}, which depends on ${other}, a secret. Whether ${field} is in use would tell its value. It can depend on a choice or a yes or no`
				);
			const values = everyValueOf(ownIn(record.fields, other));
			if (!values)
				return refuse(`${at}, which depends on ${other}. It can depend on a choice or a yes or no`);
			if (among.length === 0)
				refuse(`${at}, which waits for no value of ${other}. Name one, or leave ${field} out`);
			const strange = among.find((value) => !values.includes(value));
			if (strange !== undefined)
				refuse(
					`${at}, which waits for ${other} to be ${String(strange)}, and ${other} has no such value`
				);
		}
	}
};

const checkDerives = (
	name: string,
	record: RecordSchema,
	{ when, derives }: Use,
	access: Access,
	between: readonly string[]
) => {
	for (const [field, path] of Object.entries(derives)) {
		const at = `derives of ${name} has ${field}`;
		const schema = ownFieldAt(at, record, field, between);
		if (secretIn(schema))
			refuse(
				`${at}, a secret. A copied value would lie in ${field} without encryption. Take another field`
			);
		checkReference(at, record, path);
		const reference = referenceIn(path);
		const isEmptied = acceptsNull(record.fields[reference] ?? Schema.Never) || reference in when;
		const empty = emptyValueOf(schema);
		if (isEmptied && (empty === false || !Schema.is(Schema.toType(schema))(empty)))
			refuse(
				`${at}, and ${reference} can be empty. Make ${field} Schema.NullOr(...), so that it can be empty too`
			);
		if (field in when)
			refuse(
				`${name} has ${field} in derives and in when. The server could not read the record of ${reference} again when ${field} comes back into use. Give when to a field of its own`
			);
		if (ownIn(access, field)?.readOnly)
			refuse(
				`access of ${name} has readOnly for ${field}, and nobody can send ${field}. Take readOnly out`
			);
	}
};

export const checkUse = (
	name: string,
	record: RecordSchema,
	use: Use,
	access: Access = {},
	between: readonly string[] = []
) => {
	checkWhen(name, record, use.when, between);
	checkDerives(name, record, use, access, between);
	const circle = circleIn(use);
	if (!circle) return;
	const steps = circle
		.slice(1)
		.map((field, at) => `${circle[at]} follows ${field} in ${wordOf(use, circle[at] ?? '')}`);
	refuse(`${name} runs in a circle: ${steps.join(', and ')}. Take one of them out`);
};

const wordOf = ({ derives }: Use, field: string) => (ownIn(derives, field) ? 'derives' : 'when');

export const checkHiddenUse = (name: string, use: Use, access: Access = {}) => {
	for (const field of followersIn(use))
		for (const deciding of followsOf(use, field))
			if (ownIn(access, deciding)?.hidden && !ownIn(access, field)?.hidden)
				refuse(
					`${wordOf(use, field)} of ${name} has ${field}, which depends on ${deciding}, and access can hide ${deciding}. Give ${field} the rule hidden too, because its presence tells ${deciding}`
				);
};

export const withHiddenUse = <Ac extends object>(access: Ac, use: Use): Ac => {
	const rules = access as Access;
	const hides = (field: string, viewed: never): boolean =>
		Boolean(ownIn(rules, field)?.hidden?.(viewed)) ||
		followsOf(use, field).some((deciding) => hides(deciding, viewed));
	return Object.defineProperties(
		{},
		{
			...Object.getOwnPropertyDescriptors(access),
			...Object.fromEntries(
				followersIn(use)
					.filter((field) => ownIn(rules, field)?.hidden)
					.map((field) => [
						field,
						{
							enumerable: true,
							get: () => ({ ...rules[field], hidden: (viewed: never) => hides(field, viewed) })
						}
					])
			)
		}
	) as Ac;
};

const wordFor = (value: unknown) => (value === null ? 'empty' : String(value));

const linesOfWhen = ({ fields }: RecordSchema, when: Conditions) =>
	Object.entries(when)
		.map(([field, { while: conditions, needed, ...others }]) => {
			const among = Object.entries(conditions).map(
				([deciding, values]) => `${deciding} is ${values.map(wordFor).join(' or ')}`
			);
			const isAsked = needed || isNeededInUse(fields[field] ?? Schema.Never, when[field]);
			return ` ${field} is only used while ${among.join(' and ')}${isAsked ? ', and is needed then' : ''}.${'else' in others ? ` Otherwise it is ${JSON.stringify(others.else)}.` : ''}`;
		})
		.join('');

export const linesOfUse = (record: RecordSchema, { when, derives }: Use) =>
	[
		linesOfWhen(record, when),
		...Object.entries(derives).map(
			([field, path]) => ` ${field} is copied from ${path}, and no command takes it.`
		)
	].join('');
