import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	emptyValueOf,
	followedIn,
	isEmptyAt,
	leadingTo,
	unusedIn,
	useIn,
	type RecordSchema
} from '#repo/core/internal';
import type { Values } from './kit.ts';

const and = new Intl.ListFormat('en');

export const joined = (titles: readonly string[]) => and.format(titles);

export interface Asked {
	readonly held: Values | null;
	readonly inputs: readonly string[];
	readonly sets: object;
	readonly shown: readonly string[];
}

const NONE: ReadonlySet<string> = new Set();

const decidingIn = (schema: RecordSchema) =>
	Object.values(useIn(schema).when).flatMap((each) => Object.keys(each.while));

export const usedIn = (
	schema: RecordSchema,
	typed: Values,
	{ held, inputs, sets, shown }: Asked
) => {
	const { when } = useIn(schema);
	const ruled = Object.keys(when);
	if (ruled.length === 0)
		return {
			unused: NONE,
			values: typed,
			asked: typed,
			out: ruled,
			opened: ruled,
			left: ruled,
			emptied: ruled,
			needed: ruled
		};
	const unfilled = decidingIn(schema).filter(
		(field) => inputs.includes(field) && typed[field] === undefined
	);
	const chosen: Values = {
		...typed,
		...Object.fromEntries(unfilled.map((field) => [field, null])),
		...sets
	};
	const unused = unusedIn(schema, chosen);
	const before = held ? unusedIn(schema, held) : NONE;
	const out = ruled.filter((field) => unused.has(field) && !shown.includes(field));
	const emptyOf = (field: string) => emptyValueOf(schema.fields[field] ?? Schema.Never);
	const asked: Values = {
		...chosen,
		...Object.fromEntries(out.map((field) => [field, held ? held[field] : emptyOf(field)]))
	};
	const followed = followedIn(schema, asked, held);
	const known = ruled.filter((field) => asked[field] !== undefined);
	const isDecided = (field: string): boolean =>
		Object.keys(when[field]?.while ?? {}).every(
			(deciding) => chosen[deciding] !== undefined && isDecided(deciding)
		);
	const lacks = (field: string) =>
		held !== null && !before.has(field) && isEmptyAt(schema, field, held[field]);
	return {
		unused,
		values: { ...typed, ...Struct.pick(followed, known) } as Values,
		asked,
		out,
		opened: held ? ruled.filter((field) => before.has(field) && !unused.has(field)) : [],
		left: held
			? ruled.filter(
					(field) =>
						unused.has(field) && !before.has(field) && isEmptyAt(schema, field, asked[field])
				)
			: [],
		emptied: held
			? known.filter(
					(field) =>
						Equal.equals(asked[field], held[field]) && !Equal.equals(followed[field], held[field])
				)
			: [],
		needed: ruled.filter(
			(field) => when[field]?.needed && !unused.has(field) && isDecided(field) && !lacks(field)
		)
	};
};

export const causeOf = (schema: RecordSchema, field: string, changed: readonly string[]) =>
	leadingTo(schema, field, changed)[0];

export const isLedBy = (schema: RecordSchema, field: string, deciding: string) =>
	causeOf(schema, field, [deciding]) !== undefined;

export const lossText = (title: string) => `This would empty ${title}, and you may not change it.`;

export const willEmpty = (what: string, titles: readonly string[]) =>
	titles.length === 0 ? '' : `${what} will empty ${joined(titles)}.`;

export const canBeFilled = (titles: readonly string[]) =>
	titles.length > 0 && `${joined(titles)} can be filled in now.`;

export const namedIn = (message: string, by: string, title: string) =>
	['changed', 'emptied'].reduce(
		(text, what) => text.replace(`${by} ${what} it`, `${by} ${what} ${title}`),
		message
	);
