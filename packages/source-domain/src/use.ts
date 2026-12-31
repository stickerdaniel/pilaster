import * as Schema from 'effect/Schema';
import {
	emptyValueOf,
	everyValueOf,
	fieldOf,
	fileIn,
	holdsReferences,
	partsIn,
	refuse,
	relationOf,
	secretIn,
	type Conditions,
	type RecordSchema
} from '#repo/core/internal';
import { isNeededInUse } from './flat.ts';
import { ownIn } from './offers.ts';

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

interface Rule {
	readonly hidden?: (viewed: never) => unknown;
	readonly readOnly?: (viewed: never) => unknown;
}
type Access = { readonly [field in string]?: Rule };

const OPTIONS = ['while', 'needed', 'else'];

const holdsAnyReference = (schema: Schema.Constraint) =>
	holdsReferences(schema) ||
	Object.values(partsIn(schema)?.part.fields ?? {}).some((field) => relationOf(field));

const circleIn = (when: Conditions): readonly string[] | undefined => {
	const from = (path: readonly string[]): readonly string[] | undefined => {
		const field = path.at(-1) ?? '';
		for (const next of Object.keys(ownIn(when, field)?.while ?? {})) {
			if (path.includes(next)) return [...path.slice(path.indexOf(next)), next];
			const found = from([...path, next]);
			if (found) return found;
		}
		return undefined;
	};
	return Object.keys(when)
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

export const checkWhen = (
	name: string,
	{ fields }: RecordSchema,
	when: Conditions,
	between: readonly string[] = []
) => {
	for (const [field, condition] of Object.entries(when)) {
		const at = `when of ${name} has ${field}`;
		const [list = ''] = field.split('.');
		const schema = ownIn(fields, field);
		if (field === 'id') refuse(`${at}, the key of the record. Take another field of the record`);
		if (between.includes(field))
			refuse(`${at}, an end of the link. Take another field of the record itself`);
		if (!schema)
			return refuse(
				list !== field && ownIn(fields, list)
					? `${at}, a field of a part. Take a field of the record itself`
					: `${at}, which is no field of the record. Take a field of the record itself`
			);
		checkUsed(at, schema, condition);
		if (!relationOf(schema)) fieldOf(field, schema);
		const deciding = Object.entries(condition.while ?? {});
		if (deciding.length === 0) refuse(`${at} without a condition. Leave it out`);
		for (const [other, among] of deciding) {
			if (secretIn(ownIn(fields, other)))
				refuse(
					`${at}, which depends on ${other}, a secret. Whether ${field} is in use would tell its value. It can depend on a choice or a yes or no`
				);
			const values = everyValueOf(ownIn(fields, other));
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
	const circle = circleIn(when);
	if (circle) {
		const steps = circle.slice(1).map((field, at) => `${circle[at]} follows ${field} in when`);
		refuse(`${name} runs in a circle: ${steps.join(', and ')}. Take one of them out`);
	}
};

export const checkHiddenUse = (name: string, when: Conditions, access: Access = {}) => {
	for (const [field, condition] of Object.entries(when))
		for (const deciding of Object.keys(condition.while))
			if (ownIn(access, deciding)?.hidden && !ownIn(access, field)?.hidden)
				refuse(
					`when of ${name} has ${field}, which depends on ${deciding}, and access can hide ${deciding}. Give ${field} the rule hidden too, because its presence tells ${deciding}`
				);
};

export const withHiddenUse = <Ac extends object>(access: Ac, when: Conditions): Ac => {
	const rules = access as Access;
	const hides = (field: string, viewed: never): boolean =>
		Boolean(ownIn(rules, field)?.hidden?.(viewed)) ||
		Object.keys(ownIn(when, field)?.while ?? {}).some((deciding) => hides(deciding, viewed));
	return Object.defineProperties(
		{},
		{
			...Object.getOwnPropertyDescriptors(access),
			...Object.fromEntries(
				Object.keys(when)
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

export const linesOfUse = ({ fields }: RecordSchema, when: Conditions) =>
	Object.entries(when)
		.map(([field, { while: conditions, needed, ...others }]) => {
			const among = Object.entries(conditions).map(
				([deciding, values]) => `${deciding} is ${values.map(wordFor).join(' or ')}`
			);
			const isAsked = needed || isNeededInUse(fields[field] ?? Schema.Never, when[field]);
			return ` ${field} is only used while ${among.join(' and ')}${isAsked ? ', and is needed then' : ''}.${'else' in others ? ` Otherwise it is ${JSON.stringify(others.else)}.` : ''}`;
		})
		.join('');
