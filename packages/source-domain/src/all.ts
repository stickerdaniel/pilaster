import type * as Domain from '@alchemy.run/domain';
import type { CompactionKey } from '@alchemy.run/domain/Compaction';
import type { ImplementationKey } from '@alchemy.run/domain/Saga';
import type { PolicyKey } from '@alchemy.run/domain/Policy';
import type { QueryKey } from '@alchemy.run/domain/Query';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { WorkflowEngine } from 'effect/workflow/WorkflowEngine';
import {
	CHECKED,
	refuse,
	repeatedIn,
	secretsIn,
	type Mistake,
	type Right,
	type RightPair
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { ServerOnlyLive, type ServerOnly } from './attaching.ts';
import type { DeskForget, DeskKeep, DeskStore, DeskTidy, deskOf } from './desk.ts';
import type { Actor } from './flat.ts';
import {
	PilasterEmptyPart,
	PilasterImportPart,
	PilasterImports,
	type ImportCheck,
	type Importing,
	type ImportLeftOut,
	type ImportRows,
	type importsOf
} from './import.ts';
import type { Reading } from './here-live.ts';
import type { LinkedPast, linkedPastOf } from './linked-past.ts';
import type { MarksForget, MarksKeep, marksOf, MarksStore } from './notice-marks.ts';
import { PilasterOldNotices, type Notices } from './notices.ts';
import type { From } from './origin.ts';
import type { PagesRead } from './own-rows.ts';
import type { PeopleOf } from './people.ts';
import type { PulseQuery, pulseOf } from './pulse.ts';
import {
	PilasterRunWork,
	type ManyAction,
	type RunAnswers,
	type RunBegins,
	type RunForget,
	type RunResults,
	type runsOf,
	type RunStore,
	type Working
} from './run.ts';
import type { Searched, SearchQuery, searchOf } from './search.ts';
import type {
	AggregateIn,
	AggregateOf,
	DecisionsIn,
	EndsIn,
	QueriesIn,
	ViewsIn
} from './resource-parts.ts';
import { guardsWith, type Standings } from './standing.ts';
import type { RecordStore } from './store.ts';
import {
	PilasterKeepTeam,
	PilasterTeam,
	PilasterTidyTeam,
	type ShareViews,
	type sharingOf
} from './team.ts';
import type { NeededBy } from './work.ts';

type AnyLayer = Layer.Layer<never, unknown, unknown>;

type AggregatesReadBy<Decision> = Decision extends { readonly reads: infer Reads }
	? Reads[keyof Reads]
	: never;
type ByName<Aggregates> = {
	readonly [
		Each in Aggregates as Each extends { readonly aggregateName: infer Name extends string }
			? Name
			: never
	]: Each;
};
type AsOneDecision<Decisions> = Decisions & {
	readonly reads: ByName<AggregatesReadBy<Decisions>>;
};

type RepeatedIn<Names, Seen = never, Repeated = never> = Names extends readonly [
	infer First,
	...infer Rest
]
	? RepeatedIn<Rest, Seen | First, Repeated | Extract<First, Seen>>
	: Repeated;
type ListedTwice<Rs extends readonly Registered[]> = Extract<
	RepeatedIn<{ readonly [I in keyof Rs]: Rs[I]['resourceName'] }>,
	string
>;

export interface Registered {
	new (_: never): object;
	readonly from: From;
	readonly resourceName: string;
	readonly right: RightPair;
	readonly searched: Searched;
	readonly reading: Reading;
	readonly many: readonly ManyAction[];
	readonly works: readonly Working[];
	readonly actions: readonly unknown[];
	readonly importing: readonly Importing[];
	readonly starts: readonly unknown[];
	readonly lenses: readonly unknown[];
	readonly views: readonly Domain.View.Any[];
	readonly projections: readonly Domain.Projection.Any[];
	readonly policies: readonly Domain.Policy.Any[];
	readonly rewrites: readonly Domain.Rewrite.Any[];
	readonly queries: readonly Domain.Query.Any[];
	readonly layer: AnyLayer;
}

type HostOf<A> = A extends Context.Key<infer Host, unknown> ? Host : never;
type Joined<Lists, Done extends readonly unknown[] = readonly []> = Lists extends readonly [
	infer First extends readonly unknown[],
	...infer Rest
]
	? Joined<Rest, readonly [...Done, ...First]>
	: Done;

type RunsFor<Session extends Right, Person extends Actor> = ReturnType<
	typeof runsOf<Session, Person>
>;

type DeskFor<Session extends Right, Person extends Actor> = ReturnType<
	typeof deskOf<Session, Person>
>;

type MarksFor<Session extends Right, Person extends Actor> = ReturnType<
	typeof marksOf<Session, Person>
>;

interface Own<Session extends Right, Person extends Actor> {
	readonly runs: RunsFor<Session, Person>;
	readonly imports: ReturnType<typeof importsOf<Session, Person>>;
	readonly desk: DeskFor<Session, Person>;
	readonly marks: MarksFor<Session, Person>;
	readonly sharingFor: ReturnType<typeof sharingOf<Session, Person>>;
	readonly pulse: ReturnType<typeof pulseOf<Session, Person>>;
	readonly search: ReturnType<typeof searchOf<Session, Person>>;
	readonly pastFor: ReturnType<typeof linkedPastOf<Session, Person>>;
}

type OwnLayer<Rs extends readonly Registered[], Person> = Layer.Layer<
	| PolicyKey<'PilasterRunBegins'>
	| Notices
	| ImplementationKey<'PilasterOldNotices'>
	| ImplementationKey<'PilasterRunWork'>
	| QueryKey<'PilasterRunAnswer'>
	| QueryKey<'PilasterResult'>
	| QueryKey<'PilasterImportCheck'>
	| QueryKey<'PilasterImportLeft'>
	| PolicyKey<'PilasterTidyDesk'>
	| CompactionKey<'PilasterKeepDesk'>
	| CompactionKey<'PilasterKeepNoticeMarks'>
	| PolicyKey<'PilasterTidyTeam'>
	| CompactionKey<'PilasterKeepTeam'>
	| QueryKey<'PilasterPulse'>
	| QueryKey<'PilasterSearch'>
	| QueryKey<'PilasterLinkPast'>,
	never,
	| RecordStore
	| WorkflowEngine
	| (Rs[number]['starts'][number] extends never ? never : PeopleOf<Person>)
	| NeededBy<Rs[number]['actions']>
	| PagesRead<Rs[number]>
>;

export interface All<
	Rs extends readonly Registered[],
	Session extends Right = Right,
	Person extends Actor = Actor
> {
	readonly aggregates: readonly [
		...{ readonly [I in keyof Rs]: AggregateIn<Rs[I]> },
		RunStore<Session>,
		DeskStore<Session>,
		MarksStore<Session>,
		typeof PilasterImports,
		typeof PilasterImportPart,
		typeof PilasterTeam,
		...Joined<{ [I in keyof Rs]: EndsIn<Rs[I]> }>
	];
	readonly decisions: [ListedTwice<Rs>] extends [never]
		? readonly [
				AsOneDecision<
					(readonly [
						...Joined<{ [I in keyof Rs]: DecisionsIn<Rs[I]> }>,
						ImportRows<Session>,
						ShareViews<Session>
					])[number]
				>
			]
		: readonly [Mistake<`Records.all takes ${ListedTwice<Rs>} twice`>];
	readonly views: Joined<{ [I in keyof Rs]: ViewsIn<Rs[I]> }>;
	readonly projections: Joined<{ [I in keyof Rs]: Rs[I]['projections'] }>;
	readonly queries: readonly [
		...Joined<{ [I in keyof Rs]: QueriesIn<Rs[I]> }>,
		RunAnswers<Session>,
		RunResults<Session>,
		ImportCheck<Session>,
		ImportLeftOut<Session>,
		PulseQuery<Session>,
		SearchQuery<Session>,
		LinkedPast<Session>
	];
	readonly policies: readonly [
		RunBegins<Session>,
		DeskTidy<Session>,
		typeof PilasterTidyTeam,
		...Joined<{ [I in keyof Rs]: Rs[I]['policies'] }>
	];
	readonly sagas: readonly [typeof PilasterRunWork, typeof PilasterOldNotices];
	readonly rewrites: readonly [
		RunForget<Session>,
		typeof PilasterEmptyPart,
		DeskForget<Session>,
		MarksForget<Session>,
		...Joined<{ [I in keyof Rs]: Rs[I]['rewrites'] }>
	];
	readonly compactions: readonly [DeskKeep<Session>, MarksKeep<Session>, typeof PilasterKeepTeam];
	readonly layer: Layer.Layer<
		Layer.Success<Rs[number]['layer'] | OwnLayer<Rs, Person>>,
		Layer.Error<Rs[number]['layer']>,
		Layer.Services<Rs[number]['layer'] | OwnLayer<Rs, Person>>
	>;
	readonly sealed: Effect.Effect<number, never, RecordStore>;
	readonly guards: Layer.Layer<
		Standings | ServerOnly | Notices,
		never,
		HostOf<AggregateOf<Rs[number]['from']>> | RecordStore
	>;
}

export const allWith =
	<Session extends Right, Person extends Actor>(
		setup: Setup<Session, Person>,
		{ runs, imports, desk, marks, sharingFor, pulse, search, pastFor }: Own<Session, Person>
	) =>
	<const Rs extends readonly Registered[]>(...resources: Rs) => {
		const many = resources.flatMap(({ many }) => many);
		const works = resources.flatMap(({ works }) => works);
		const importing = resources.flatMap(({ importing }) => importing);
		const searched = resources.map(({ searched }) => searched);
		const links = resources.flatMap(({ from, searched }) => ('between' in from ? [searched] : []));
		const linkedPast = pastFor(links);
		const withSecrets = searched
			.map(({ listed }) => listed)
			.filter(({ origin }) => secretsIn(origin.sighted.schema.fields).length > 0);
		if (CHECKED) {
			const twice = repeatedIn(many.map(({ start }) => start.command.tag));
			if (twice)
				refuse(
					`Two actions on many records would start with ${twice}. Let one of them run on one record, or give it a command of its own`
				);
			const worked = repeatedIn(works.map(({ action }) => action.actionName));
			if (worked) refuse(`Two resources offer the work ${worked}. Keep it in one of them`);
			const imported = repeatedIn(importing.map(({ start }) => start.command.tag));
			if (imported)
				refuse(`Two resources would import with ${imported}. Leave imports out of one of them`);
		}
		const rights = new Map(resources.map(({ resourceName, right }) => [resourceName, right.list]));
		const readings = new Map(resources.map(({ resourceName, reading }) => [resourceName, reading]));
		const notices = Layer.unwrap(
			Effect.map(
				Effect.promise(() => import('./server.ts')),
				({ noticesLive }) => noticesLive(setup.session, readings)
			)
		);
		const layer = Layer.unwrap(
			Effect.map(
				Effect.promise(() => import('./server.ts')),
				({
					deskLive,
					importsLive,
					linkedPastLive,
					marksLive,
					oldNoticesLive,
					pulseLive,
					runsLive,
					sealedLive,
					searchLive,
					teamLive
				}) =>
					Layer.mergeAll(
						runsLive(setup as never, runs as never, { many, importing, works, searched }),
						importsLive(setup as never, runs as never, imports as never, importing),
						deskLive(desk as never),
						notices,
						oldNoticesLive,
						marksLive(marks as never),
						teamLive({
							Store: PilasterTeam,
							Keep: PilasterKeepTeam,
							Tidy: PilasterTidyTeam
						}),
						pulseLive(setup as never, pulse as never, desk as never, {
							rights,
							readings,
							works,
							marks: marks as never,
							searched
						}),
						searchLive(setup as never, search as never, searched),
						linkedPastLive(setup as never, linkedPast as never, links),
						withSecrets.length > 0 ? sealedLive(withSecrets) : Layer.empty
					)
			)
		);
		const linked = Layer.unwrap(
			Effect.map(
				Effect.promise(() => import('./server.ts')),
				({ linksLive }) => linksLive(links.map(({ listed }) => listed))
			)
		);
		return {
			aggregates: [
				...resources.map(({ from }) => ('aggregate' in from ? from.aggregate : from)),
				runs.PilasterRun,
				desk.Store,
				marks.Store,
				PilasterImports,
				PilasterImportPart,
				PilasterTeam,
				...resources.flatMap(({ from }) =>
					'End' in from ? [from.End as Domain.Aggregate.Any] : []
				)
			],
			decisions: [
				...resources.flatMap(({ from, starts }) => [
					...('decisions' in from ? (from.decisions as []) : []),
					...starts
				]),
				imports.givingFor(importing),
				sharingFor(readings)
			],
			views: resources.flatMap(({ views }) => views),
			projections: resources.flatMap(({ projections }) => projections),
			queries: [
				...resources.flatMap(({ queries }) => queries),
				runs.PilasterRunAnswer,
				runs.PilasterResult,
				imports.PilasterImportCheck,
				imports.PilasterImportLeft,
				pulse,
				search,
				linkedPast
			],
			policies: [
				runs.PilasterRunBegins,
				desk.Tidy,
				PilasterTidyTeam,
				...resources.flatMap(({ policies }) => policies)
			],
			sagas: [PilasterRunWork, PilasterOldNotices],
			rewrites: [
				runs.PilasterForgetRun,
				PilasterEmptyPart,
				desk.Forget,
				marks.Forget,
				...resources.flatMap(({ rewrites }) => rewrites)
			],
			compactions: [desk.Keep, marks.Keep, PilasterKeepTeam],
			sealed: Effect.flatMap(
				Effect.promise(() => import('./server.ts')),
				({ sealedIn }) => sealedIn(withSecrets)
			),
			guards: Layer.mergeAll(guardsWith(setup.person), ServerOnlyLive, notices),
			layer: resources
				.reduce<AnyLayer>((merged, { layer }) => Layer.merge(merged, layer), layer)
				.pipe(Layer.provide(linked))
		} as unknown as All<Rs, Session, Person>;
	};
