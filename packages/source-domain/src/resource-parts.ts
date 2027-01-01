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

type Of<T, Part extends string> = T[Part & keyof T];
export type AggregateOf<O> = 'aggregate' extends keyof O ? Of<O, 'aggregate'> : O;
type DefinitionOf<A> = Extract<Of<A, 'definition'>, AnyAggregate>;
type NameOf<A> = Name<Of<A, 'aggregateName'>>;
export interface AggregateIn<R extends Parted> extends AggregateClass<
	NameOf<AggregateOf<R['from']>>,
	DefinitionOf<AggregateOf<R['from']>>
> {
	readonly kind: 'Aggregate';
}

type EndOf<O> = 'between' extends keyof O ? Of<O, 'End'> : never;
export interface EndIn<R extends Parted> extends AggregateClass<
	NameOf<EndOf<R['from']>>,
	DefinitionOf<EndOf<R['from']>>
> {
	readonly kind: 'Aggregate';
}
export type EndsIn<R extends Parted> = [EndOf<R['from']>] extends [never]
	? readonly []
	: readonly [EndIn<R>];

type Decided<R extends Parted> = 'decisions' extends keyof R['from']
	? readonly [...Extract<Of<R['from'], 'decisions'>, readonly unknown[]>, ...R['starts']]
	: R['starts'];
type CommandAt<R extends Parted, I> = Of<At<Decided<R>, I>, 'command'>;
export interface CommandIn<R extends Parted, I> extends Common {
	new (
		input: Of<CommandAt<R, I>, '~type.make.in'>,
		options?: Schema.MakeOptions
	): Of<CommandAt<R, I>, 'Type'> & { readonly _tag: string };
	make: Of<CommandAt<R, I>, 'make'>;
	makeOption: Of<CommandAt<R, I>, 'makeOption'>;
	makeEffect: Of<CommandAt<R, I>, 'makeEffect'>;
	readonly kind: 'Command';
	readonly tag: Of<CommandAt<R, I>, 'tag'>;
	readonly fields: Of<CommandAt<R, I>, 'fields'>;
	readonly Type: Of<CommandAt<R, I>, 'Type'>;
	readonly Encoded: Of<CommandAt<R, I>, 'Encoded'>;
	readonly DecodingServices: Of<CommandAt<R, I>, 'DecodingServices'>;
	readonly EncodingServices: Of<CommandAt<R, I>, 'EncodingServices'>;
	readonly '~type.make.in': Of<CommandAt<R, I>, '~type.make.in'>;
	readonly '~type.make': Of<CommandAt<R, I>, '~type.make'>;
	readonly events: Of<CommandAt<R, I>, 'events'>;
	readonly rejects: Of<CommandAt<R, I>, 'rejects'>;
	readonly reply: Of<CommandAt<R, I>, 'reply'>;
	readonly middleware: Of<CommandAt<R, I>, 'middleware'>;
	readonly rpc: Of<CommandAt<R, I>, 'rpc'>;
}
export interface PanelCommandIn<R extends Parted, I> extends CommandIn<R, I> {
	readonly servesPanel: true;
}
type NamedCommand<R extends Parted, I> = 'servesPanel' extends keyof CommandAt<R, I>
	? PanelCommandIn<R, I>
	: CommandIn<R, I>;
export type CommandsIn<R extends Parted, Ds = Decided<R>> = {
	readonly [I in keyof Ds]: NamedCommand<R, I>;
}[keyof Ds & `${number}`];
export type ReadBy<D> = D extends unknown ? NamesIn<Of<D, 'reads'>> : never;
type NamesIn<Reads> = NameOf<Reads[keyof Reads]>;
export type ReadsIn<R extends Parted> = ReadBy<Decided<R>[number]>;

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
