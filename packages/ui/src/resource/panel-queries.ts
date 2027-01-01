import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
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
	type AnyAction,
	type AnyResource,
	type HereWord,
	type PanelSources
} from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import type { Desk } from '../pages/desk.ts';
import type { OwnPage } from '../pages/own-page.ts';
import type { AnyRoutes } from '../pages/routes.ts';
import { Caller } from '../session/sessions.ts';
import { HereArgs, Presence, presence } from './here.ts';
import { Attempt, changedBy, newAttempt } from './resource-queries.ts';
import { changedHere } from './still.ts';
import {
	hasWaiting,
	ReadOwnWaiting,
	RefreshWaiting,
	untilNextRound,
	withWaiting
} from './waiting.ts';

const [SOON, LATER] = ['2 seconds', '30 seconds'] as const;
const UNTIL_THE_ROWS_ARE_WRITTEN = '1 second';

export class PanelUnread extends Schema.TaggedError<PanelUnread>()('PanelUnread', {}) {}

export class ReadServed extends Query.Service<ReadServed>()('ui/ReadServed', {
	success: Schema.Struct({
		runs: Schema.Boolean,
		pins: Schema.Boolean,
		notices: Schema.Boolean,
		waiting: Schema.Boolean
	}),
	staleTime: '365 days'
}) {}

const isRunning = (awaited: readonly string[] | null, runs: Pulse['runs']) => {
	if (!awaited) return false;
	const isOver = (id: string) => runs.some((run) => run.id === id && run.stands._tag === 'Ended');
	return !awaited.every(isOver) || !runs.every(({ id }) => isOver(id));
};

export class ReadPulse extends Query.Service<ReadPulse>()('ui/ReadPulse', {
	args: {
		awaited: Schema.NullOr(Schema.Array(Schema.String)),
		here: Schema.optional(HereArgs),
		desk: Schema.optionalKey(Schema.Boolean)
	},
	success: Schema.Struct({
		...Pulse.fields,
		asked: Schema.Number,
		counted: Schema.optionalKey(Schema.Number)
	}),
	error: PanelUnread,
	staleTime: 0,
	idleTimeToLive: 0,
	refetchInterval: (result, { awaited, desk }) => {
		if (AsyncResult.isFailure(result)) return awaited?.length ? SOON : LATER;
		const { runs, here, waiting, asked, counted } = result.value;
		if (isRunning(awaited, runs)) return SOON;
		return awaited || desk || here || waiting ? untilNextRound(asked, counted) : undefined;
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

export class LateCalls extends Context.Service<
	LateCalls,
	Pick<Caller['Service'], 'whileSignedIn'> &
		Pick<PanelSources, 'arrange' | 'exported' | 'imports' | 'linkPast' | 'runs' | 'share'> & {
			readonly isDeclared: (entry: string) => boolean;
			readonly notices?:
				| {
						readonly read: Effect.Effect<Pulse, unknown>;
						readonly mark: NonNullable<PanelSources['mark']>;
						readonly places: Places;
				  }
				| undefined;
		}
>()('ui/LateCalls') {}

export interface Places {
	readonly routes: AnyRoutes;
	readonly desks: ReadonlyMap<string, Desk>;
	readonly ownPages: readonly OwnPage[];
}

const Refusal = Schema.Struct({ rejection: Schema.Struct({ field: Schema.String }) });

export const panelQueries = (
	resources: readonly AnyResource[],
	isDeclared: (entry: string) => boolean,
	places: Places
) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const panel: PanelSources = Option.getOrElse(
				yield* Effect.serviceOption(PanelSource),
				() => ({})
			);
			const { runs, arrange, share, exported, imports, linkPast, mark, counted = [] } = panel;
			const names = resources.filter(hasWaiting).map(({ resourceName }) => resourceName);
			const waiting =
				panel.pulse && names.some((name) => counted.includes(name))
					? withWaiting(panel.pulse)
					: undefined;
			const pulse = waiting?.pulse ?? panel.pulse;
			const { whileSignedIn, isStored } = yield* Caller;
			const cache = yield* Query.Cache;
			const resourceOf = (name: string) =>
				resources.find(({ resourceName }) => resourceName === name);
			const read = <A>(call: Effect.Effect<A, unknown> | undefined) =>
				call
					? Effect.mapError(whileSignedIn(call), () => new PanelUnread())
					: Effect.fail(new PanelUnread());
			let [desk, team]: [Pulse['desk'], NonNullable<Pulse['team']> | null] = [null, null];
			const ask = (here?: HereWord, notices?: true) =>
				pulse
					? Effect.map(
							pulse({
								desk: desk?.revision ?? null,
								team: team?.revision ?? null,
								...(here && { here }),
								...(notices && { notices })
							}),
							(answer) => {
								desk = answer.desk ?? desk;
								team = answer.team ?? team;
								return { ...answer, desk, team };
							}
						)
					: Effect.succeed({ runs: [], desk: null, team: null });
			const told = yield* presence(
				ask,
				Effect.when(Effect.provideService(ReadPulse.invalidate(), Query.Cache, cache), isStored)
			);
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
				Layer.succeed(LateCalls, {
					arrange,
					exported,
					imports,
					isDeclared,
					linkPast,
					notices: mark && { read: whileSignedIn(ask(undefined, true)), mark, places },
					runs,
					share,
					whileSignedIn
				}),
				ReadServed.toLayer(() =>
					Effect.succeed({
						runs: runs !== undefined && pulse !== undefined,
						pins: arrange !== undefined && pulse !== undefined,
						notices: mark !== undefined && pulse !== undefined,
						waiting: waiting !== undefined
					})
				).pipe(
					Layer.tap((answers) =>
						ReadServed.get({}).pipe(
							Effect.provide(answers),
							Effect.provideService(Query.Cache, cache)
						)
					)
				),
				ReadPulse.toLayer((args) =>
					Effect.flatMap(Clock.currentTimeMillis, (asked) =>
						Effect.map(
							read(pulse || args.here ? (args.here ? told.open(args.here) : ask()) : undefined),
							(answer) => {
								const counted = waiting?.follows(isRunning(args.awaited, answer.runs));
								return { ...answer, asked, ...(counted !== undefined && { counted }) };
							}
						)
					)
				),
				Layer.succeed(Presence, told),
				ReadAnswer.toLayer(({ id }) => read(runs?.answer(id))),
				RefreshRows.toLayer(({ resource: name }) => {
					const resource = resourceOf(name);
					const refresh = Effect.forEach(
						resource ? changedBy(resource) : [],
						(query) => query.invalidate(),
						{ discard: true }
					);
					return Effect.andThen(changedHere(cache), refresh).pipe(
						Effect.provideService(Query.Cache, cache)
					);
				}),
				RefreshWaiting.toLayer(() =>
					Effect.gen(function* () {
						yield* Effect.sleep(UNTIL_THE_ROWS_ARE_WRITTEN);
						waiting?.forget();
						yield* waiting ? ReadPulse.invalidate() : Effect.void;
						yield* ReadOwnWaiting.invalidate();
					}).pipe(Effect.provideService(Query.Cache, cache))
				),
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
