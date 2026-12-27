import type * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import type * as Schema from 'effect/Schema';
import { refuse, type Mistake } from './declare.ts';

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

export interface Rejection extends Schema.Constraint {
	readonly Type: { readonly _tag: string };
}

export interface Command extends Guarded {
	readonly kind: 'Command';
	readonly tag: string;
	readonly fields: Schema.Struct.Fields;
	readonly Type: object;
	readonly rejects: readonly Rejection[];
	readonly reply: Schema.Constraint | undefined;
	readonly servesPanel?: true;
}

export const startTagOf = <C extends Command>({ tag }: C) => `${tag}OnMany` as `${C['tag']}OnMany`;

export interface Query extends Guarded {
	readonly kind: 'Query';
	readonly queryName: string;
}

type NameOf<G extends Command | Query> = G extends Command
	? G['tag']
	: G extends Query
		? G['queryName']
		: never;

type KeyOf<R extends Right> = R['Identifier'] extends {
	readonly key: infer Key extends string;
}
	? Key
	: string;

type Lacking<G extends Command | Query, R extends Right> = Exclude<R, G['middleware'][number]>;

export type Carries<G extends Command | Query, R extends Right> = [Lacking<G, R>] extends [never]
	? unknown
	: Mistake<`${NameOf<G>} does not carry the right ${KeyOf<Lacking<G, R>>}`>;

export const checkCarries = (guarded: Command | Query, right: Right) => {
	const name = guarded.kind === 'Command' ? guarded.tag : guarded.queryName;
	if (!guarded.middleware.includes(right)) refuse(`${name} does not carry the right ${right.key}`);
};

type RefusingWith<M, Failure> = M extends Right
	? [Extract<M['error']['Type'], Failure>] extends [never]
		? never
		: M
	: never;

type RefusedBy<M, Every extends Right> = M extends Right
	? {
			readonly _tag: 'Denied';
			readonly rights: ReadonlyArray<KeyOf<M | RefusingWith<Every, M['error']['Type']>>>;
			readonly error: M['error']['Type'];
		}
	: never;

export type Denied<G extends Guarded> = RefusedBy<G['middleware'][number], G['middleware'][number]>;

export type RejectionsOf<Q> = Q extends {
	readonly definition: { readonly rejects?: ReadonlyArray<infer R extends Rejection> };
}
	? R['Type']
	: never;

export type Rejected<Rejection> = [Rejection] extends [never]
	? never
	: { readonly _tag: 'Rejected'; readonly rejection: Rejection };
