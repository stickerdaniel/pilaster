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
	inputOfMany,
	PanelSource,
	Pulse,
	refusedInputs,
	RunAnswer,
	type AnyResource
} from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import { Caller } from '../session/sessions.ts';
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
				StartRun.toLayer(
					Effect.fn(function* ({ resource: name, action: actionName, chosen, typed, attempt }) {
						const resource = resourceOf(name);
						const action =
							resource && actionsOf(resource).find((each) => each.actionName === actionName);
						if (!runs || !action) return StartAnswer.Refused({ field: null });
						const input = inputOfMany(action, typed);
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
					})
				)
			);
		})
	);
