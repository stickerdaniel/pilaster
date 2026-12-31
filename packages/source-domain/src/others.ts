import type * as Domain from '@alchemy.run/domain';
import type { FieldFilter } from '@alchemy.run/domain/Filter';
import {
	CHECKED,
	listMistake,
	offersIn,
	refuse,
	refuseUnknown,
	relationsOf,
	type FieldOf,
	type LensAsked,
	type ListOf,
	type Mistake,
	type Others,
	type RecordSchema,
	type ReferenceOf
} from '#repo/core/internal';
import {
	endsBeside,
	listedBy,
	listedFor,
	listedOf,
	originOf,
	type From,
	type Listed,
	type NameIn
} from './origin.ts';

type SchemaIn<O> = O extends From ? O['schema'] : never;
type Plain<S extends RecordSchema> = Omit<S['Type'], ListOf<S>>;

export type WhereWith<S extends RecordSchema, Of, But = never> = {
	readonly [Name in Exclude<keyof Plain<S>, But> | Extract<keyof Of, string>]?: FieldFilter<
		Name extends keyof Plain<S> ? Plain<S>[Name] : boolean
	>;
} & {
	readonly AND?: ReadonlyArray<WhereWith<S, Of, But>>;
	readonly OR?: ReadonlyArray<WhereWith<S, Of, But>>;
	readonly NOT?: WhereWith<S, Of, But>;
};

export type Has<Of, Person> = {
	readonly [Name in keyof Of]: {
		readonly of: () => Of[Name];
		readonly through: string;
		readonly where?: (asked: LensAsked<Person>) => Domain.Filter<Plain<SchemaIn<Of[Name]>>>;
	};
};

const severalMistake = <Field extends string, Of extends string>(field: Field, of: Of) =>
	`The field ${field} of ${of} holds a list of references, and a condition asks through a field with one reference` as const;

const namedMistake = <Whose extends string, Name extends string, From extends string>(
	whose: Whose,
	name: Name,
	from: From
) => `${whose} has a condition named ${name}, as a field of ${from}. Give it another name` as const;

type WrongThrough<Field extends string, Of extends From, O extends From> =
	Field extends ReferenceOf<Of['schema'], O['schema']>
		? Field extends ListOf<Of['schema']>
			? ReturnType<typeof severalMistake<Field, NameIn<Of>>>
			: never
		: ReturnType<typeof listMistake<Field, NameIn<Of>, NameIn<O>>>;

export type Throughs<Through> = {
	readonly [Name in keyof Through]: { readonly through: Through[Name] };
};

export type HasFits<Of, Through, O extends From, Whose extends string> = {
	readonly [Name in keyof Of]: Name extends FieldOf<O['schema']>
		? Mistake<ReturnType<typeof namedMistake<Whose, Name, NameIn<O>>>>
		: Name extends keyof Through
			? [WrongThrough<Extract<Through[Name], string>, Extract<Of[Name], From>, O>] extends [never]
				? unknown
				: {
						readonly through: Mistake<
							WrongThrough<Extract<Through[Name], string>, Extract<Of[Name], From>, O>
						>;
					}
			: unknown;
};

interface Declared {
	readonly of: () => From;
	readonly through: string;
	readonly where?: (asked: LensAsked<never>) => object;
}

const KNOWN: Record<keyof Declared, true> = { of: true, through: true, where: true };

interface Named {
	readonly schema: RecordSchema;
	readonly name: string;
}

const namedAs = (from: From): Named => ({
	schema: from.schema,
	name: originOf(from).aggregate.aggregateName
});

const checkOther = (whose: string, name: string, from: Named, { of, through }: Declared) => {
	const other = of();
	const { aggregate: asked } = originOf(other);
	if (!listedFor(other.schema))
		refuse(
			`The condition ${name} of ${whose} asks ${asked.aggregateName}, and no resource of the panel shows it, so nobody would have the right to it. Make a resource for it with Records.Resource`
		);
	const reference = relationsOf(other.schema).find(
		({ field, inner }) => field === through && inner === undefined
	);
	if (reference?.relation() !== from.schema)
		refuse(listMistake(through, asked.aggregateName, from.name));
	if (reference?.isList) refuse(severalMistake(through, asked.aggregateName));
};

const checkName = (whose: string, name: string, from: Named, declared: object) => {
	refuseUnknown(`The condition ${name} of ${whose}`, declared, KNOWN);
	if (Object.hasOwn(from.schema.fields, name)) refuse(namedMistake(whose, name, from.name));
};

export const othersFrom = (whose: string, from: From, has: object = {}): Others =>
	Object.fromEntries(
		Object.entries(has as Readonly<Record<string, Declared>>).map(([name, declared]) => {
			if (CHECKED) checkName(whose, name, namedAs(from), declared);
			const listed = () => {
				if (CHECKED) checkOther(whose, name, namedAs(from), declared);
				return listedBy(declared);
			};
			const { through, where } = declared;
			return [
				name,
				{
					through,
					where,
					of: () => listed().resource(),
					ends: () => endsBeside(listed(), through).map(({ target }) => target.resource())
				}
			];
		})
	);

export const checkOffered = ({ origin }: Listed) => {
	const { aggregate, sighted } = origin;
	for (const [path, { has = {} }] of Object.entries(offersIn(sighted.schema))) {
		const relation = relationsOf(sighted.schema).find(({ field }) => field === path);
		if (!relation) continue;
		const target = listedOf(relation.relation(), path);
		const from = {
			schema: target.origin.sighted.schema,
			name: target.origin.aggregate.aggregateName
		};
		const whose = `${path} in offers of ${aggregate.aggregateName}`;
		for (const [name, declared] of Object.entries(has)) {
			checkName(whose, name, from, declared);
			const { of = () => aggregate as unknown as From } = declared;
			checkOther(whose, name, from, { ...declared, of } as Declared);
		}
	}
};
