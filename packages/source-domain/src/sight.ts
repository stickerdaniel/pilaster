import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import * as DateTime from 'effect/DateTime';
import { accessOf, hides, LIST_PLACE, type RecordSchema, type Rule } from '#repo/core/internal';

export type RulesOn<F extends PropertyKey, Person, Values> = {
	readonly [Field in F]?: Rule<Person, Values>;
};

export type Checked<Ac, F extends PropertyKey, Person, Values> = {
	readonly [Field in keyof Ac]: Field extends F
		? (Ac[Field] & Rule<Person, Values>) | Extract<Ac[Field], undefined>
		: `Nobody asks an access rule for ${Field & string}`;
};

export interface Rules<S extends RecordSchema, Person> {
	readonly sees?: ((person: Person) => Domain.Filter<S['Type']>) | undefined;
	readonly access?: RulesOn<keyof S['fields'], Person, S['Type']> | undefined;
}

export type MayHide<O> = O extends { readonly access?: infer Ac }
	? {
			[F in keyof NonNullable<Ac>]-?: NonNullable<Ac>[F] extends infer One
				? One extends unknown
					? 'hidden' extends keyof NonNullable<One>
						? F
						: never
					: never
				: never;
		}[keyof NonNullable<Ac>]
	: never;

interface Sighted<S extends RecordSchema, Person> extends Rules<S, Person> {
	readonly schema: S;
}

export type AnyRecord = { readonly id: string } & { readonly [field in string]?: unknown };
export type Where = Domain.Filter<{ readonly id: string }>;
export type AnySighted = Sighted<RecordSchema, never>;

const everything: Where = {};
export const nothing: Where = { OR: [] };

const isUnknown = (operand: unknown): boolean =>
	operand === undefined ||
	(typeof operand === 'object' &&
		operand !== null &&
		!DateTime.isDateTime(operand) &&
		Object.values(operand).some(isUnknown));

const closedWhereUnknown = (where: Where | undefined, isNegated = false): Where => {
	const unknown = isNegated ? everything : nothing;
	if (where === undefined) return unknown;
	const joined = (among: readonly Where[] | undefined, join: (each: readonly Where[]) => Where) =>
		among ? join(among.map((each) => closedWhereUnknown(each, isNegated))) : unknown;
	return {
		AND: Object.keys(where).map((key) => {
			if (key === 'AND') return joined(where.AND, (AND) => ({ AND }));
			if (key === 'OR') return joined(where.OR, (OR) => ({ OR }));
			if (key === 'NOT') return { NOT: closedWhereUnknown(where.NOT, !isNegated) };
			const operand = (where as Readonly<Record<string, unknown>>)[key];
			const never = { [isNegated ? 'notIn' : 'in']: [] };
			return { [key]: isUnknown(operand) ? never : operand } as Where;
		})
	};
};

export const closedWhere = (where: object) => closedWhereUnknown(where as Where);

export const rowsFor = ({ sees }: AnySighted, person: unknown): Where =>
	sees ? closedWhereUnknown(sees(person as never) as Where | undefined) : everything;

export const seesAll = ({ sees }: AnySighted, person: unknown) => {
	const where = sees ? (sees(person as never) as Where | undefined) : everything;
	return where !== undefined && Object.keys(where).length === 0;
};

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

const asking =
	<Answer>(ask: (ruled: never, field: never, viewed: never) => Answer) =>
	({ schema, access = {} }: AnySighted, field: string, person: unknown, values: object) =>
		ask({ schema, access } as never, field as never, { person, values } as never);

const accessTo = asking(accessOf);
const isHidden = asking(hides);

export const withheldFrom = (sighted: AnySighted, person: unknown, record: AnyRecord) =>
	Object.keys(sighted.access ?? {}).filter((field) => isHidden(sighted, field, person, record));

export const lockedFor = (sighted: AnySighted, person: unknown, record: AnyRecord) =>
	Object.keys(sighted.access ?? {}).filter(
		(field) => accessTo(sighted, field, person, record) === 'readOnly'
	);

export const closedAmong = (
	sighted: AnySighted,
	fields: readonly string[],
	person: unknown,
	valuesFor: (field: string) => object
) => fields.find((field) => accessTo(sighted, field, person, valuesFor(field)) !== 'open');

export const seenPartOf = (sighted: AnySighted, person: unknown, record: AnyRecord): AnyRecord => {
	const withheld = withheldFrom(sighted, person, record);
	const closed = LIST_PLACE in sighted.schema.fields ? withheld : [...withheld, LIST_PLACE];
	return Object.fromEntries(
		Object.entries(record).filter(([field]) => !closed.includes(field))
	) as AnyRecord;
};
