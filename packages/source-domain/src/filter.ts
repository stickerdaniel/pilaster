import type { ArrayOps, FieldFilter, OrderedOps, StringOps } from '@alchemy.run/domain/Filter';

type Some<V, Ops> = [V] extends [never] ? never : Ops;

type Among<V> =
	| Some<Extract<V, string>, StringOps<Extract<V, string>>>
	| Some<Extract<V, number>, OrderedOps<Extract<V, number>>>;

interface Lists<E> extends Omit<ArrayOps<E>, 'some' | 'every' | 'none'> {
	readonly some?: FieldWhere<E>;
	readonly every?: FieldWhere<E>;
	readonly none?: FieldWhere<E>;
}

export type FieldWhere<V> =
	FieldFilter<V> | Among<V> | (V extends ReadonlyArray<infer E> ? Lists<E> : never);

export type WhereOf<T> = {
	readonly [K in keyof T]?: FieldWhere<T[K]>;
} & {
	readonly AND?: ReadonlyArray<WhereOf<T>>;
	readonly OR?: ReadonlyArray<WhereOf<T>>;
	readonly NOT?: WhereOf<T>;
};
