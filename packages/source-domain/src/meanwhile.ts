import type * as Schema from 'effect/Schema';
import {
	differencesIn,
	fieldsOfPart,
	isPartsChange,
	mergedInto,
	partsById,
	partsHeldIn,
	partsIn,
	pathOf,
	pathOfPart,
	type Part,
	type Touched
} from '#repo/core/internal';

type Fields = Schema.Struct.Fields;
type Values = Readonly<Record<string, unknown>>;

interface Claim {
	readonly path: string;
	readonly isWhole?: boolean;
	readonly isGone?: boolean;
}

const claimsOn = (
	list: string,
	fields: Fields,
	stored: readonly Part[],
	value: unknown
): readonly Claim[] => {
	if (!isPartsChange(value)) return [];
	const held = partsById(stored);
	const whole = (id: string): Claim => ({ path: pathOfPart(list, id), isWhole: true });
	return [
		...Object.entries(value.changed).flatMap(([id, changed]): readonly Claim[] => {
			const path = pathOfPart(list, id);
			const part = held.get(id);
			if (!part) return [{ path, isGone: true }];
			const wanted = { ...part, ...mergedInto(fields, part, changed) };
			const paths = differencesIn(fields, part, wanted).map((each) => pathOf(path, each.path));
			return paths.length === 0 ? [] : [path, ...paths].map((path) => ({ path }));
		}),
		...value.added.flatMap((part) => {
			const former = held.get(part.id);
			return former && differencesIn(fields, former, part).length > 0 ? [whole(part.id)] : [];
		}),
		...value.removed.flatMap((id) => (held.has(id) ? [whole(id)] : []))
	];
};

export const touchedMeanwhile = <T extends Touched>(
	fields: Fields,
	{
		stored,
		edited,
		changes,
		touched,
		since
	}: {
		readonly stored: Values;
		readonly edited: Values;
		readonly changes: Values;
		readonly touched: readonly T[];
		readonly since: number;
	}
): ReadonlyArray<T | { readonly field: string }> => {
	const claims = [
		...differencesIn(fields, stored, edited)
			.filter(({ part }) => !part)
			.map(({ path }): Claim => ({ path })),
		...Object.entries(fields).flatMap(([field, schema]) => {
			const parts = partsIn(schema);
			return parts
				? claimsOn(field, fieldsOfPart(parts), partsHeldIn(stored[field]), changes[field])
				: [];
		})
	];
	const found = touched.filter(
		({ field, revision }) =>
			revision > since &&
			claims.some(
				({ path, isWhole }) => field === path || (isWhole && field.startsWith(pathOf(path, '')))
			)
	);
	const gone = claims.flatMap(({ path, isGone }) =>
		isGone && !found.some(({ field }) => field === path) ? [{ field: path }] : []
	);
	return [...found, ...gone];
};
