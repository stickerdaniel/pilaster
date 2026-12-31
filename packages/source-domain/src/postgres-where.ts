import type * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { Fragment } from 'effect/sql/Statement';
import { refuse } from '#repo/core/internal';
import { KINDS, type Kind } from './flat.ts';
import { answersIn } from './held.ts';

const PRIVATE_PLANE = 0x100000;
const LAST_CODE_POINT = '\u{10FFFF}';
const TYPES = { string: 'text', number: 'float8', boolean: 'boolean' } as const;

export const typeOf = (kind: Kind | undefined) => (kind ? TYPES[kind] : 'jsonb');

const LONGEST_NAME = 63;

export const quoted = (name: string) => {
	if (name.includes('\0') || new TextEncoder().encode(name).length > LONGEST_NAME)
		refuse(`Postgres takes names of up to ${LONGEST_NAME} bytes, so shorten ${name}`);
	return `"${name.replaceAll('"', '""')}"`;
};

export const storable = (text: string) =>
	text.replace(/\0|\p{Surrogate}/gu, (unit) =>
		String.fromCodePoint(PRIVATE_PLANE + unit.charCodeAt(0))
	);

const STORED = /[\u{100000}\u{10D800}-\u{10DFFF}]/gu;

export const restored = (text: string) =>
	text.replace(STORED, (stored) =>
		String.fromCharCode((stored.codePointAt(0) ?? PRIVATE_PLANE) - PRIVATE_PLANE)
	);

export const ordered = (text: string) =>
	storable(text).replace(/[\uE000-\uFFFF]/g, `${LAST_CODE_POINT}$&`);

export const disordered = (text: string) =>
	restored(text.replace(/\u{10FFFF}([\uE000-\uFFFF])/gu, '$1'));

export const orderedIn = (sql: SqlClient, text: Fragment) =>
	sql`(CASE WHEN octet_length(${text}) = length(${text}) THEN ${text}
		ELSE regexp_replace(${text}, ${'([\uE000-\uFFFF])'}, ${`${LAST_CODE_POINT}\\1`}, 'g') END)`;

const isObject = (value: unknown): value is object =>
	typeof value === 'object' &&
	value !== null &&
	!Array.isArray(value) &&
	!DateTime.isDateTime(value);

export const plain = (value: unknown): unknown => {
	if (typeof value === 'string') return storable(value);
	if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
	if (Array.isArray(value)) return value.map(plain);
	return isObject(value)
		? Object.fromEntries(Object.entries(value).map(([key, inner]) => [storable(key), plain(inner)]))
		: value;
};

export interface Place {
	readonly at: Fragment;
	readonly kind: Kind | undefined;
	readonly indexed?: Fragment | undefined;
}

const COMPARED = { lt: '<', lte: '<=', gt: '>', gte: '>=' } as const;

export const filtersOn = (sql: SqlClient, placeOf: (field: string) => Place) => {
	const never = sql`FALSE`;
	const always = sql`TRUE`;
	const every = (clauses: readonly Fragment[]) => (clauses.length > 0 ? sql.and(clauses) : always);
	const some = (clauses: readonly Fragment[]) => (clauses.length > 0 ? sql.or(clauses) : never);
	const not = (clause: Fragment) => sql`(NOT ${clause})`;
	const typed = (kind: Kind | undefined) => sql.literal(typeOf(kind));
	const isA = (at: Fragment, type: string) => sql`COALESCE(jsonb_typeof(${at}) = ${type}, FALSE)`;
	const inside = (at: Fragment, kind: Kind) =>
		sql`(CASE WHEN jsonb_typeof(${at}) = ${kind} THEN (${at} #>> '{}')::${typed(kind)} END)`;

	const read = ({ at, kind }: Place, wanted: Kind) => {
		if (kind === undefined) return inside(at, wanted);
		return kind === wanted ? at : undefined;
	};

	const holds = (at: Fragment, test: Fragment) => sql`(${at} IS NOT NULL AND ${at} ${test})`;

	const among = (place: Place, operands: readonly unknown[]): Fragment => {
		const values = operands.map(plain);
		const groups = Map.groupBy(values, (value) => typeof value);
		return some([
			...(values.includes(null) ? [sql`${place.at} IS NULL`] : []),
			...KINDS.flatMap((kind) => {
				const group = groups.get(kind);
				const at = group && read(place, kind);
				if (!at) return [];
				const wanted =
					group.length === 1
						? sql`${String(group[0])}::${typed(kind)}`
						: sql`ANY(${group.map(String)}::${typed(kind)}[])`;
				return [holds(at, sql`= ${wanted}`)];
			}),
			...(place.kind === undefined ? (groups.get('object') ?? []) : []).flatMap((value) =>
				value === null ? [] : [holds(place.at, sql`= ${JSON.stringify(value)}::jsonb`)]
			)
		]);
	};

	const compared = (place: Place, operator: keyof typeof COMPARED, operand: unknown) => {
		const value = plain(operand);
		const sign = sql.literal(COMPARED[operator]);
		const kind = typeof value;
		if (kind !== 'string' && kind !== 'number') return never;
		const at = read(place, kind);
		if (!at) return never;
		if (typeof value === 'number') return holds(place.indexed ?? at, sql`${sign} ${value}::float8`);
		const key = sql`regexp_replace(${at}, ${'([\\uE000-\\uFFFF])'}, ${`${LAST_CODE_POINT}\\1`}, 'g')`;
		return sql`(${at} IS NOT NULL AND ${key} COLLATE "C" ${sign} ${ordered(String(operand))})`;
	};

	const texts = (place: Place, test: (at: Fragment) => Fragment) => {
		const at = read(place, 'string');
		return at ? sql`(${at} IS NOT NULL AND ${test(at)})` : never;
	};

	const items = ({ at, kind }: Place, test: Fragment) =>
		kind === undefined ? sql`(${isA(at, 'array')} AND ${test})` : never;

	const itemsOf = (at: Fragment) =>
		sql`jsonb_array_elements(CASE WHEN jsonb_typeof(${at}) = 'array' THEN ${at} ELSE '[]' END) AS item(value)`;
	const item: Place = { at: sql`NULLIF(item.value, 'null')`, kind: undefined };
	const lengthOf = (at: Fragment): Place => ({
		at: sql`(CASE WHEN jsonb_typeof(${at}) = 'array' THEN jsonb_array_length(${at}) END)::float8`,
		kind: 'number'
	});
	const anyItem = (at: Fragment, test: Fragment) =>
		sql`EXISTS (SELECT 1 FROM ${itemsOf(at)} WHERE ${test})`;

	const OPERATORS: {
		readonly [operator in string]?: (place: Place, operand: never) => Fragment;
	} = {
		equals: (place, operand: unknown) => among(place, [operand]),
		not: (place, operand: unknown) => not(among(place, [operand])),
		in: among,
		notIn: (place, operands: readonly unknown[]) => not(among(place, operands)),
		lt: (place, operand: unknown) => compared(place, 'lt', operand),
		lte: (place, operand: unknown) => compared(place, 'lte', operand),
		gt: (place, operand: unknown) => compared(place, 'gt', operand),
		gte: (place, operand: unknown) => compared(place, 'gte', operand),
		contains: (place, part: string) =>
			texts(place, (at) => sql`strpos(${at}, ${storable(part)}) > 0`),
		startsWith: (place, part: string) =>
			texts(place, (at) => sql`starts_with(${at}, ${storable(part)})`),
		endsWith: (place, part: string) =>
			texts(place, (at) => sql`right(${at}, char_length(${storable(part)})) = ${storable(part)}`),
		some: (place, wanted: unknown) => items(place, anyItem(place.at, field(item, wanted))),
		every: (place, wanted: unknown) =>
			items(place, not(anyItem(place.at, not(field(item, wanted))))),
		none: (place, wanted: unknown) => items(place, not(anyItem(place.at, field(item, wanted)))),
		has: (place, wanted: unknown) =>
			items(
				place,
				typeof wanted === 'string'
					? sql`${place.at} @> ${JSON.stringify([storable(wanted)])}::jsonb`
					: anyItem(place.at, among(item, [wanted]))
			),
		isEmpty: (place, wanted: boolean) =>
			items(place, sql`(${lengthOf(place.at).at} = 0) = ${wanted}`),
		length: (place, wanted: unknown) => items(place, field(lengthOf(place.at), wanted))
	};

	const operatorsIn = (wanted: object) => {
		const entries = Object.entries(wanted).map(
			([operator, operand]) =>
				[Object.hasOwn(OPERATORS, operator) ? OPERATORS[operator] : undefined, operand] as const
		);
		return entries.length > 0 && entries.every(([test]) => test) ? entries : undefined;
	};

	const field = (place: Place, wanted: unknown): Fragment => {
		if (!isObject(wanted)) return among(place, [wanted]);
		const operators = operatorsIn(wanted);
		if (operators)
			return every(operators.map(([test, operand]) => test?.(place, operand as never) ?? never));
		if (place.kind !== undefined) return never;
		const { at } = place;
		return sql`(${isA(at, 'object')} AND ${matching(wanted as Domain.Filter<unknown>, (key) => ({
			at: sql`NULLIF(${at} -> ${storable(key)}::text, 'null')`,
			kind: undefined
		}))})`;
	};

	const answered = (clause: Fragment, wanted: unknown) => {
		const { yes, no } = answersIn(wanted);
		if (yes) return no ? always : clause;
		return no ? not(clause) : never;
	};

	const matching = (
		filter: Domain.Filter<unknown>,
		placeIn: (field: string) => Place = placeOf,
		has: { readonly [name in string]?: Fragment } = {}
	): Fragment => {
		const { AND, OR, NOT, ...fields } = filter;
		return every([
			...(AND ? [every(AND.map((each) => matching(each, placeIn, has)))] : []),
			...(OR ? [some(OR.map((each) => matching(each, placeIn, has)))] : []),
			...(NOT ? [not(matching(NOT, placeIn, has))] : []),
			...Object.entries(fields).flatMap(([name, wanted]) => {
				if (wanted === undefined) return [];
				const clause = Object.hasOwn(has, name) ? has[name] : undefined;
				return [clause ? answered(clause, wanted) : field(placeIn(name), wanted)];
			})
		]);
	};

	return {
		matching: (filter: Domain.Filter<unknown>, has?: { readonly [name in string]?: Fragment }) =>
			matching(filter, placeOf, has),
		every,
		some
	};
};
