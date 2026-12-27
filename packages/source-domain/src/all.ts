import type * as Domain from '@alchemy.run/domain';
import type { ImplementationKey } from '@alchemy.run/domain/Saga';
import type { PolicyKey } from '@alchemy.run/domain/Policy';
import type { QueryKey } from '@alchemy.run/domain/Query';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { WorkflowEngine } from 'effect/workflow/WorkflowEngine';
import { refuse, repeatedIn, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import type { From } from './origin.ts';
import type { PeopleOf } from './people.ts';
import { PilasterRunWork, type ManyAction, type runsOf } from './run.ts';
import type { RecordStore } from './store.ts';

type AnyLayer = Layer.Layer<never, unknown, unknown>;

export interface Registered {
	readonly from: From;
	readonly many: readonly ManyAction[];
	readonly starts: readonly unknown[];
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

type RunsFor<Session extends Right, Person extends Actor> = ReturnType<
	typeof runsOf<Session, Person>
>;

type RunLayer<Rs extends readonly Registered[], Person> = Layer.Layer<
	| PolicyKey<'PilasterRunBegins'>
	| ImplementationKey<'PilasterRunWork'>
	| QueryKey<'PilasterRunAnswer'>,
	never,
	| RecordStore
	| WorkflowEngine
	| (Rs[number]['starts'][number] extends never ? never : PeopleOf<Person>)
>;

export interface All<
	Rs extends readonly Registered[],
	Session extends Right = Right,
	Person extends Actor = Actor
> {
	readonly aggregates: readonly [
		...{ readonly [I in keyof Rs]: AggregateOf<Rs[I]['from']> },
		RunsFor<Session, Person>['PilasterRun']
	];
	readonly decisions: readonly [
		...Joined<{ [I in keyof Rs]: DecisionsOf<Rs[I]['from']> }>,
		...Joined<{ [I in keyof Rs]: Rs[I]['starts'] }>
	];
	readonly views: Joined<{ [I in keyof Rs]: Rs[I]['views'] }>;
	readonly projections: { readonly [I in keyof Rs]: Rs[I]['projection'] };
	readonly queries: readonly [
		...Joined<{ [I in keyof Rs]: Rs[I]['queries'] }>,
		RunsFor<Session, Person>['PilasterRunAnswer']
	];
	readonly policies: readonly [RunsFor<Session, Person>['PilasterRunBegins']];
	readonly sagas: readonly [typeof PilasterRunWork];
	readonly rewrites: readonly [RunsFor<Session, Person>['PilasterForgetRun']];
	readonly layer: Layer.Layer<
		Layer.Success<Rs[number]['layer'] | RunLayer<Rs, Person>>,
		Layer.Error<Rs[number]['layer']>,
		Layer.Services<Rs[number]['layer'] | RunLayer<Rs, Person>>
	>;
}

export const allWith =
	<Session extends Right, Person extends Actor>(
		setup: Setup<Session, Person>,
		runs: RunsFor<Session, Person>
	) =>
	<const Rs extends readonly Registered[]>(...resources: Rs) => {
		const many = resources.flatMap(({ many }) => many);
		const twice = repeatedIn(many.map(({ start }) => start.command.tag));
		if (twice)
			refuse(
				`Two actions on many records would start with ${twice}. Let one of them run on one record, or give it a command of its own`
			);
		const layer = Layer.unwrap(
			Effect.map(
				Effect.promise(() => import('./server.ts')),
				({ runsLive }) => runsLive(setup as never, runs as never, many)
			)
		);
		return {
			aggregates: [
				...resources.map(({ from }) => ('aggregate' in from ? from.aggregate : from)),
				runs.PilasterRun
			],
			decisions: [
				...resources.flatMap(({ from }) => ('decisions' in from ? (from.decisions as []) : [])),
				...many.map(({ start }) => start)
			],
			views: resources.flatMap(({ views }) => views),
			projections: resources.map(({ projection }) => projection),
			queries: [...resources.flatMap(({ queries }) => queries), runs.PilasterRunAnswer],
			policies: [runs.PilasterRunBegins],
			sagas: [PilasterRunWork],
			rewrites: [runs.PilasterForgetRun],
			layer: resources.reduce<AnyLayer>((merged, { layer }) => Layer.merge(merged, layer), layer)
		} as unknown as All<Rs, Session, Person>;
	};
