import type * as Domain from '@alchemy.run/domain';
import type { AggregateClass, AnyDefinition as AnyAggregate } from '@alchemy.run/domain/Aggregate';
import type { AnyDefinition as AnyQuery, QueryClass } from '@alchemy.run/domain/Query';
import type { ViewClass } from '@alchemy.run/domain/View';
import type * as Schema from 'effect/Schema';
import type { Common } from './generated.ts';

export interface Parted {
	readonly from: object;
	readonly starts: readonly unknown[];
	readonly views: readonly Domain.View.Any[];
	readonly queries: readonly Domain.Query.Any[];
}

type Name<T> = Extract<T, string>;
type At<List, I> = I extends keyof List ? List[I] : never;

export type AggregateOf<O> = O extends { readonly aggregate: infer A } ? A : O;
type DefinitionOf<A> = A extends { readonly definition: infer D extends AnyAggregate } ? D : never;
type NameOf<A> = A extends { readonly aggregateName: infer N } ? Name<N> : never;
export interface AggregateIn<R extends Parted> extends AggregateClass<
	NameOf<AggregateOf<R['from']>>,
	DefinitionOf<AggregateOf<R['from']>>
> {
	readonly kind: 'Aggregate';
}

type EndOf<O> = O extends { readonly between: unknown; readonly End: infer End } ? End : never;
export interface EndIn<R extends Parted> extends AggregateClass<
	NameOf<EndOf<R['from']>>,
	DefinitionOf<EndOf<R['from']>>
> {
	readonly kind: 'Aggregate';
}
export type EndsIn<R extends Parted> = [EndOf<R['from']>] extends [never]
	? readonly []
	: readonly [EndIn<R>];

type Decided<R extends Parted> = R['from'] extends {
	readonly decisions: infer Own extends readonly unknown[];
}
	? readonly [...Own, ...R['starts']]
	: R['starts'];
type DecisionAt<R extends Parted, I> = Extract<At<Decided<R>, I>, Domain.Decision.Any>;
type CommandAt<R extends Parted, I> = DecisionAt<R, I>['command'];
type FieldsOf<C> = C extends { readonly fields: infer Fields } ? Fields : never;
export interface CommandIn<R extends Parted, I> extends Common {
	new (
		input: CommandAt<R, I>['~type.make.in'],
		options?: Schema.MakeOptions
	): CommandAt<R, I>['Type'] & { readonly _tag: string };
	make: CommandAt<R, I>['make'];
	makeOption: CommandAt<R, I>['makeOption'];
	makeEffect: CommandAt<R, I>['makeEffect'];
	readonly kind: 'Command';
	readonly tag: CommandAt<R, I>['tag'];
	readonly fields: FieldsOf<CommandAt<R, I>>;
	readonly Type: CommandAt<R, I>['Type'];
	readonly Encoded: CommandAt<R, I>['Encoded'];
	readonly DecodingServices: CommandAt<R, I>['DecodingServices'];
	readonly EncodingServices: CommandAt<R, I>['EncodingServices'];
	readonly '~type.make.in': CommandAt<R, I>['~type.make.in'];
	readonly '~type.make': CommandAt<R, I>['~type.make'];
	readonly events: CommandAt<R, I>['events'];
	readonly rejects: CommandAt<R, I>['rejects'];
	readonly reply: CommandAt<R, I>['reply'];
	readonly middleware: CommandAt<R, I>['middleware'];
	readonly rpc: CommandAt<R, I>['rpc'];
}
export interface PanelCommandIn<R extends Parted, I> extends CommandIn<R, I> {
	readonly servesPanel: true;
}
type NamedCommand<R extends Parted, I> =
	CommandAt<R, I> extends { readonly servesPanel: true } ? PanelCommandIn<R, I> : CommandIn<R, I>;
export type CommandsIn<R extends Parted, Ds = Decided<R>> = {
	readonly [I in keyof Ds]: Extract<NamedCommand<R, I>, Domain.Command.Any>;
}[keyof Ds & `${number}`];
export type ReadBy<D> = D extends { readonly reads: infer Reads }
	? Extract<Reads[keyof Reads], { readonly aggregateName: string }>['aggregateName']
	: never;
export type ReadsIn<R extends Parted> = ReadBy<Extract<Decided<R>, readonly unknown[]>[number]>;

type QueryAt<R extends Parted, I> = Extract<At<R['queries'], I>, Domain.Query.Any>;
type Refused<D extends AnyQuery> = Domain.Aggregate.InstanceOf<NonNullable<D['rejects']>[number]>;
export interface QueryIn<R extends Parted, I> extends QueryClass<
	QueryAt<R, I>['queryName'],
	QueryAt<R, I>['definition'],
	QueryAt<R, I>['~input'],
	QueryAt<R, I>['~result'],
	undefined,
	Refused<QueryAt<R, I>['definition']>,
	QueryAt<R, I>['middleware']
> {
	readonly kind: 'Query';
}
export type QueriesIn<R extends Parted, Qs = R['queries']> = {
	readonly [I in keyof Qs]: QueryIn<R, I>;
};

type PartsOfView<V> =
	V extends ViewClass<
		infer N,
		infer Definition,
		infer S,
		infer State,
		infer Key,
		infer Computed,
		infer Out
	>
		? {
				readonly name: N;
				readonly definition: Definition;
				readonly schema: S;
				readonly state: State;
				readonly key: Key;
				readonly computed: Computed;
				readonly out: Out;
			}
		: never;
type ViewAt<R extends Parted, I> = PartsOfView<At<R['views'], I>>;
export interface ViewIn<R extends Parted, I> extends ViewClass<
	ViewAt<R, I>['name'],
	ViewAt<R, I>['definition'],
	ViewAt<R, I>['schema'],
	ViewAt<R, I>['state'],
	ViewAt<R, I>['key'],
	ViewAt<R, I>['computed'],
	ViewAt<R, I>['out']
> {
	readonly kind: 'View';
}
export type ViewsIn<R extends Parted, Vs = R['views']> = {
	readonly [I in keyof Vs]: ViewIn<R, I>;
};
