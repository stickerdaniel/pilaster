import type * as Domain from '@alchemy.run/domain';
import type { ListOf, PartHeldIn, RecordSchema, TargetOf } from '#repo/core/internal';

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
	'id' | ListOf<S>
>;

export type OffersOn<S extends RecordSchema, Followed> = {
	readonly [Path in keyof Followed]: {
		readonly follows?: ReadonlyArray<Followed[Path]> & ReadonlyArray<FollowedIn<HolderOf<S, Path>>>;
		readonly where: (asked: {
			readonly record: Pick<
				HolderOf<S, Path>['Type'],
				'id' | (Followed[Path] & FollowedIn<HolderOf<S, Path>>)
			>;
		}) => Fitting<TargetAt<S, Path>>;
	};
};
