import type * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import type * as Schema from 'effect/Schema';
import type { Mistake } from './declare.ts';

export type Right = RpcMiddleware.AnyService;

export interface RightPair {
	readonly list: Right;
	readonly record: Right;
}

export type RightsOf<R> = R extends RightPair
	? Pick<R, 'list' | 'record'>
	: R extends Right
		? { readonly list: R; readonly record: R }
		: never;

export type OneRightOrTwo<R> = R extends Right | RightPair ? unknown : Right | RightPair;

interface Guarded {
	readonly middleware: readonly Right[];
}

interface Rejection extends Schema.Constraint {
	readonly Type: { readonly _tag: string };
}

export interface Command extends Guarded {
	readonly kind: 'Command';
	readonly tag: string;
	readonly fields: Schema.Struct.Fields;
	readonly Type: object;
	readonly rejects: readonly Rejection[];
	readonly reply: Schema.Constraint | undefined;
}

export interface Query extends Guarded {
	readonly kind: 'Query';
	readonly queryName: string;
}

type NameOf<G extends Command | Query> = G extends Command
	? G['tag']
	: G extends Query
		? G['queryName']
		: never;

export type KeyOf<R extends Right> = R['Identifier'] extends {
	readonly key: infer Key extends string;
}
	? Key
	: string;

export type Carries<G extends Command | Query, R extends Right> = [R] extends [
	G['middleware'][number]
]
	? unknown
	: Mistake<`${NameOf<G>} does not carry the right ${KeyOf<R>}`>;
