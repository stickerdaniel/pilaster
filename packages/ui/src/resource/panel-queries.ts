import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { Command, Query, UiSchema } from 'effect/ui';
import {
	actionsOf,
	Chosen,
	inputAgain,
	inputOfMany,
	PanelSource,
	Pulse,
	refusedInputs,
	RunAnswer,
	SearchAnswer,
	type AnyAction,
	type AnyResource
} from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import { Caller } from '../session/sessions.ts';
import { findIn } from './own-search.ts';
import { Attempt, changedBy, newAttempt } from './resource-queries.ts';

const [SOON, LATER] = ['2 seconds', '30 seconds'] as const;

class PanelUnread extends Schema.TaggedError<PanelUnread>()('PanelUnread', {}) {}

export class ReadServed extends Query.Service<ReadServed>()('ui/ReadServed', {
	success: Schema.Struct({ runs: Schema.Boolean }),
	staleTime: '365 days'
}) {}

export class ReadPulse extends Query.Service<ReadPulse>()('ui/ReadPulse', {
	args: { desk: Schema.NullOr(Schema.String), awaited: Schema.Array(Schema.String) },
	success: Pulse,
	error: PanelUnread,
	staleTime: 0,
	refetchInterval: (result, { awaited }) => {
		if (AsyncResult.isFailure(result)) return SOON;
		const { runs } = result.value;
		const isOver = (id: string) => runs.some((run) => run.id === id && run.stands._tag === 'Ended');
		return awaited.every(isOver) && runs.every(({ id }) => isOver(id)) ? LATER : SOON;
	}
}) {}

export class ReadAnswer extends Query.Service<ReadAnswer>()('ui/ReadAnswer', {
	args: { id: Schema.String },
	success: RunAnswer,
	error: PanelUnread,
	staleTime: 0,
	refetchInterval: (result) =>
		AsyncResult.isSuccess(result) && result.value.stands._tag === 'Ended' ? undefined : SOON
}) {}

export class ReadSearch extends Query.Service<ReadSearch>()('ui/ReadSearch', {
	args: { term: Schema.String, only: Schema.NullOr(Schema.String) },
	success: Schema.Struct({ term: Schema.String, ...SearchAnswer.fields }),
	error: PanelUnread,
	staleTime: 0,
	refetchInterval: (result, { only }) =>
		AsyncResult.isFailure(result) && only === null ? SOON : undefined
}) {}

export class SearchAgain extends Command.Service<SearchAgain>()('ui/SearchAgain', {
	args: { term: Schema.String, only: Schema.String }
}) {}

export const StartAnswer = UiSchema.TaggedEnum({
	Started: { id: Schema.String },
	Refused: { field: Schema.NullOr(Schema.String) },
	Invalid: {
		inputs: Schema.Array(
			Schema.Struct({ input: Schema.String, message: Schema.UndefinedOr(Schema.String) })
		)
	},
	Denied: {},
	Unanswered: { attempt: Attempt }
});

export class StartRun extends Command.Service<StartRun>()('ui/StartRun', {
	args: {
		resource: Schema.String,
		action: Schema.String,
		chosen: Chosen,
		typed: Schema.Record(Schema.String, Schema.Unknown),
		attempt: Schema.NullOr(Attempt)
	},
	success: StartAnswer,
	invalidates: () => [ReadPulse]
}) {}

export class RefreshRows extends Command.Service<RefreshRows>()('ui/RefreshRows', {
	args: { resource: Schema.String }
}) {}

export class RepeatRun extends Command.Service<RepeatRun>()('ui/RepeatRun', {
	args: {
		resource: Schema.String,
		action: Schema.String,
		ids: Schema.Array(Schema.String),
		input: Schema.Json,
		attempt: Schema.NullOr(Attempt)
	},
	success: StartAnswer,
	invalidates: () => [ReadPulse]
}) {}

export class CancelRun extends Command.Service<CancelRun>()('ui/CancelRun', {
	args: { id: Schema.String },
	success: Schema.Struct({ answered: Schema.Boolean }),
	invalidates: () => [ReadPulse]
}) {}

const Refusal = Schema.Struct({ rejection: Schema.Struct({ field: Schema.String }) });

export const panelQueries = (resources: readonly AnyResource[]) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const { runs, pulse } = Option.getOrElse(yield* Effect.serviceOption(PanelSource), () => ({
				runs: undefined,
				pulse: undefined
			}));
			const { whileSignedIn } = yield* Caller;
			const cache = yield* Query.Cache;
			const resourceOf = (name: string) =>
				resources.find(({ resourceName }) => resourceName === name);
			const read = <A>(call: Effect.Effect<A, unknown> | undefined) =>
				call
					? Effect.mapError(whileSignedIn(call), () => new PanelUnread())
					: Effect.fail(new PanelUnread());
			const start = Effect.fn(function* (
				{
					resource: name,
					action: actionName,
					chosen,
					attempt
				}: {
					readonly resource: string;
					readonly action: string;
					readonly chosen: Chosen;
					readonly attempt: Attempt | null;
				},
				inputFor: (action: AnyAction) => ReturnType<typeof inputOfMany>
			) {
				const resource = resourceOf(name);
				const action =
					resource && actionsOf(resource).find((each) => each.actionName === actionName);
				if (!runs || !action) return StartAnswer.Refused({ field: null });
				const input = inputFor(action);
				if (Result.isFailure(input))
					return StartAnswer.Invalid({ inputs: refusedInputs(action, input.failure) });
				const once = attempt ?? (yield* newAttempt);
				const { commandId: id } = once;
				const sent = yield* Effect.result(
					whileSignedIn(untilAnswered(runs.start(action, { id, chosen, input: input.success })))
				);
				if (Result.isSuccess(sent)) return StartAnswer.Started({ id });
				if (sent.failure._tag === 'Denied') return StartAnswer.Denied();
				if (sent.failure._tag !== 'Rejected') return StartAnswer.Unanswered({ attempt: once });
				const refusal = Schema.decodeUnknownOption(Refusal)(sent.failure);
				return StartAnswer.Refused({
					field: Option.match(refusal, {
						onNone: () => null,
						onSome: ({ rejection }) => rejection.field
					})
				});
			});
			return Layer.mergeAll(
				ReadServed.toLayer(() => Effect.succeed({ runs: runs !== undefined })),
				ReadPulse.toLayer(({ desk }) => read(pulse?.({ desk }))),
				ReadAnswer.toLayer(({ id }) => read(runs?.answer(id))),
				RefreshRows.toLayer(({ resource: name }) => {
					const resource = resourceOf(name);
					return Effect.forEach(
						resource ? changedBy(resource) : [],
						(query) => query.invalidate(),
						{ discard: true }
					).pipe(Effect.provideService(Query.Cache, cache));
				}),
				StartRun.toLayer(({ typed, ...run }) => start(run, (action) => inputOfMany(action, typed))),
				RepeatRun.toLayer(({ ids, input, ...run }) =>
					start({ ...run, chosen: { ids } }, (action) => inputAgain(action, input))
				),
				CancelRun.toLayer(({ id }) =>
					runs
						? Effect.match(whileSignedIn(untilAnswered(runs.cancel(id))), {
								onSuccess: () => ({ answered: true }),
								onFailure: () => ({ answered: false })
							})
						: Effect.succeed({ answered: false })
				)
			);
		})
	);

export const searchQueries = (searchable: readonly AnyResource[]) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const search = Option.getOrUndefined(yield* Effect.serviceOption(PanelSource))?.search;
			const { whileSignedIn } = yield* Caller;
			const cache = yield* Query.Cache;
			const own = yield* Effect.forEach(
				searchable.filter(({ resourceName }) => !search?.resources.includes(resourceName)),
				(resource) => Effect.map(findIn(resource), (find) => ({ resource, find }))
			);
			return Layer.mergeAll(
				ReadSearch.toLayer(
					Effect.fnUntraced(function* (asked) {
						const { term, only } = asked;
						const among = own.filter(
							({ resource }) => only === null || only === resource.resourceName
						);
						const isServed = search !== undefined && (only === null || among.length === 0);
						const answers = yield* Effect.all(
							[
								...(isServed
									? [Effect.mapError(whileSignedIn(search.find(asked)), () => new PanelUnread())]
									: []),
								...among.map(({ find }) => find(asked))
							],
							{ concurrency: 'unbounded' }
						);
						return {
							term,
							groups: answers.flatMap(({ groups }) => groups),
							unanswered: answers.flatMap(({ unanswered }) => unanswered)
						};
					})
				),
				SearchAgain.toLayer((asked) =>
					Effect.provideService(ReadSearch.invalidate(asked), Query.Cache, cache)
				)
			);
		})
	);
