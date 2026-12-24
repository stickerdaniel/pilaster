import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import { accessOf, hiddenIn, type AnyResource, type RecordSchema, type Rule } from '#repo/core';

export interface Rules<S extends RecordSchema, Person> {
	readonly sees?: ((person: Person) => Domain.Filter<S['Type']>) | undefined;
	readonly access?: { readonly [F in keyof S['fields']]?: Rule<Person, S['Type']> } | undefined;
}

interface Sighted<S extends RecordSchema, Person> extends Rules<S, Person> {
	readonly schema: S;
}

export type AnyRecord = { readonly id: string } & { readonly [field in string]?: unknown };
export type Where = Domain.Filter<{ readonly id: string }>;
export type AnySighted = Sighted<RecordSchema, never>;

const everything = {};

export const rowsFor = ({ sees }: AnySighted, person: unknown) =>
	(sees?.(person as never) ?? everything) as Where;

export const isInSight = (sighted: AnySighted, person: unknown, record: AnyRecord) =>
	matches<{ readonly id: string }>(rowsFor(sighted, person), record);

interface Demand {
	readonly field: string;
	readonly where: Where;
}

const demandsIn = ({ AND = [], OR = [], NOT, ...fields }: Where): readonly Demand[] => [
	...Object.entries(fields).map(([field, wanted]) => ({
		field,
		where: { [field]: wanted } as Where
	})),
	...[...AND, ...OR].flatMap(demandsIn),
	...(NOT ? demandsIn(NOT) : []).map(({ field, where }) => ({ field, where: { NOT: where } }))
];

export const outOfSightBy = (sighted: AnySighted, person: unknown, record: AnyRecord) => [
	...new Set(
		demandsIn(rowsFor(sighted, person)).flatMap(({ field, where }) =>
			matches(where, record) ? [] : [field]
		)
	)
];

const accessTo = (
	{ schema, access = {} }: AnySighted,
	field: string,
	person: unknown,
	values: object
) => accessOf({ schema, access } as never, field as never, { person, values } as never);

export const mayHide = (resource: AnyResource, field: string, person: unknown) =>
	hiddenIn(resource, person, { filters: {}, sort: { by: field } }) !== undefined;

export const withheldFrom = (sighted: AnySighted, person: unknown, record: AnyRecord) =>
	Object.keys(sighted.access ?? {}).filter(
		(field) => accessTo(sighted, field, person, record) === 'hidden'
	);

export const closedAmong = (
	sighted: AnySighted,
	fields: readonly string[],
	person: unknown,
	values: object
) => fields.find((field) => accessTo(sighted, field, person, values) !== 'open');

export const seenPartOf = (sighted: AnySighted, person: unknown, record: AnyRecord): AnyRecord => {
	const withheld = withheldFrom(sighted, person, record);
	return Object.fromEntries(
		Object.entries(record).filter(([field]) => !withheld.includes(field))
	) as AnyRecord;
};
