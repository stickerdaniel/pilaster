import type * as Domain from '@alchemy.run/domain';
import type * as Schema from 'effect/Schema';
import {
	fieldsOfPart,
	offersIn,
	partsIn,
	pathOf,
	refuse,
	relationsOf,
	secretIn,
	type ListOf,
	type OffersIn,
	type PartHeldIn,
	type RecordSchema,
	type SecretOf,
	type TargetOf
} from '#repo/core/internal';
import { kindOf } from './flat.ts';

type Stamp = 'createdAt' | 'changedAt' | 'archivedAt' | 'archivedBy';
type Fitting<S extends RecordSchema> = Domain.Filter<Omit<S['Type'], ListOf<S> | Stamp>>;

type HolderOf<S extends RecordSchema, Path> = Path extends `${infer List}.${string}`
	? List extends keyof S['fields']
		? Extract<PartHeldIn<S['fields'][List]>, RecordSchema>
		: never
	: S;
type NameOf<Path> = Path extends `${string}.${infer Inner}` ? Inner : Path;
type TargetAt<S extends RecordSchema, Path> =
	NameOf<Path> extends keyof HolderOf<S, Path>['fields']
		? Extract<TargetOf<HolderOf<S, Path>['fields'][NameOf<Path>]>, RecordSchema>
		: never;
type FollowedIn<S extends RecordSchema> = Exclude<
	keyof S['fields'] & keyof S['Type'] & string,
	'id' | ListOf<S> | SecretOf<S>
>;

export type OffersOn<S extends RecordSchema, Followed, Ends = never> = {
	readonly [Path in keyof Followed]: {
		readonly follows?: ReadonlyArray<Followed[Path]> &
			ReadonlyArray<Exclude<FollowedIn<HolderOf<S, Path>>, Ends>>;
		readonly where: (asked: {
			readonly record: Pick<
				HolderOf<S, Path>['Type'],
				'id' | (Followed[Path] & FollowedIn<HolderOf<S, Path>>)
			>;
		}) => Fitting<TargetAt<S, Path>>;
	};
};

export const ownIn = <A>(fields: Readonly<Record<string, A>>, field: string) =>
	Object.hasOwn(fields, field) ? fields[field] : undefined;

const relatedAt = (schema: RecordSchema, path: string) => {
	const [list = '', inner] = path.split('.');
	const parts = inner === undefined ? undefined : partsIn(schema.fields[list]);
	const relation = relationsOf(schema).find(({ field }) => field === path);
	return relation && { relation, fields: parts ? fieldsOfPart(parts) : schema.fields };
};

const isFollowable = (field: Schema.Constraint | undefined) =>
	field !== undefined && kindOf(field) !== undefined && !secretIn(field);

const inCircle = (offers: OffersIn, start: string) => {
	const within = (path: string, field: string) =>
		path.includes('.') ? pathOf(path.split('.')[0] ?? '', field) : field;
	const reached = (path: string, seen: readonly string[]): boolean =>
		(offers[path]?.follows ?? []).some((field) => {
			const next = within(path, field);
			return next === start || (!seen.includes(next) && reached(next, [...seen, next]));
		});
	return reached(start, []);
};

export const checkTold = (
	name: string,
	schema: RecordSchema,
	access: { readonly [field in string]?: { readonly hidden?: unknown } } = {}
) => {
	for (const [path, offer] of Object.entries(offersIn(schema)))
		for (const field of offer?.follows ?? [])
			if (ownIn(access, field)?.hidden && !path.includes('.'))
				refuse(
					`offers of ${name} has ${path}, which follows ${field}, and ${field} has the rule hidden. The offered records would tell its value, so leave one of the two out`
				);
};

export const checkOffers = (
	name: string,
	schema: RecordSchema,
	between: readonly string[] = []
) => {
	const offers = offersIn(schema);
	for (const [path, offer] of Object.entries(offers)) {
		const { follows = [], where, ...others } = offer ?? {};
		const at = `offers of ${name} has ${path}`;
		const related = relatedAt(schema, path);
		if (!related) return refuse(`${at}, which refers to no other record. Leave it out`);
		if (typeof where !== 'function')
			refuse(`${at} without where. Give a function that answers which records fit`);
		const [unknown] = Object.keys(others);
		if (unknown !== undefined) refuse(`${at} with ${unknown}. It takes follows and where`);
		if (related.relation.isList && follows.length > 0)
			refuse(
				`${at}, a list of references, and it follows ${follows[0]}. A change of a list names the new records alone, so leave follows out`
			);
		for (const field of follows) {
			if (between.includes(field))
				refuse(
					`${at}, which follows ${field}, an end of the link. One "Add" takes several records there, so there is no one value to follow. Leave it out of follows`
				);
			if (field === 'id' || !isFollowable(ownIn(related.fields, field)))
				refuse(
					`${at}, which follows ${field}. It can follow a text, a number, a yes or no, a choice or one reference beside it`
				);
		}
		if (inCircle(offers, path))
			refuse(`${at}, which follows itself through other fields, so nobody could choose first`);
	}
};
