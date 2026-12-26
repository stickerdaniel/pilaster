import type * as Domain from '@alchemy.run/domain';
import * as Layer from 'effect/Layer';
import type { From } from './origin.ts';

type AnyLayer = Layer.Layer<never, unknown, unknown>;

export interface Registered {
	readonly from: From;
	readonly views: readonly Domain.View.Any[];
	readonly projection: Domain.Projection.Any;
	readonly queries: readonly Domain.Query.Any[];
	readonly layer: AnyLayer;
}

type AggregateOf<O> = O extends { readonly aggregate: infer A } ? A : O;
type DecisionsOf<O> = O extends { readonly decisions: infer D extends readonly unknown[] }
	? D
	: readonly [];

type Joined<Lists> = Lists extends readonly [infer First extends readonly unknown[], ...infer Rest]
	? readonly [...First, ...Joined<Rest>]
	: readonly [];

export interface All<Rs extends readonly Registered[]> {
	readonly aggregates: { readonly [I in keyof Rs]: AggregateOf<Rs[I]['from']> };
	readonly decisions: Joined<{ [I in keyof Rs]: DecisionsOf<Rs[I]['from']> }>;
	readonly views: Joined<{ [I in keyof Rs]: Rs[I]['views'] }>;
	readonly projections: { readonly [I in keyof Rs]: Rs[I]['projection'] };
	readonly queries: Joined<{ [I in keyof Rs]: Rs[I]['queries'] }>;
	readonly layer: Layer.Layer<
		Layer.Success<Rs[number]['layer']>,
		Layer.Error<Rs[number]['layer']>,
		Layer.Services<Rs[number]['layer']>
	>;
}

export const all = <const Rs extends readonly Registered[]>(...resources: Rs) =>
	({
		aggregates: resources.map(({ from }) => ('aggregate' in from ? from.aggregate : from)),
		decisions: resources.flatMap(({ from }) => ('decisions' in from ? from.decisions : [])),
		views: resources.flatMap(({ views }) => views),
		projections: resources.map(({ projection }) => projection),
		queries: resources.flatMap(({ queries }) => queries),
		layer: resources.reduce<AnyLayer>(
			(merged, { layer }) => Layer.merge(merged, layer),
			Layer.empty
		)
	}) as unknown as All<Rs>;
