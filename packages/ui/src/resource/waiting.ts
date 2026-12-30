import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Query } from 'effect/ui';
import {
	isOwn,
	PanelSource,
	Waiting,
	type AnyResource,
	type PanelSources,
	type Pulse,
	type SourceOf,
	type Viewer
} from '#repo/core/internal';
import type { Caller } from '../session/sessions.ts';

const EACH_ROUND = 30_000;
const SHORTEST_PAUSE = 2000;
const KEPT_FOR = 25_000;

type Pulsing = NonNullable<PanelSources['pulse']>;

export const hasWaiting = ({ waits, lenses }: Pick<AnyResource, 'waits' | 'lenses'>) =>
	waits !== undefined || lenses.some((lens) => lens.waits);

export const withWaiting = (pulse: Pulsing) => {
	let last: { readonly at: number; readonly waiting: Pulse['waiting'] } | null = null;
	let turn = 0;
	let isRunning = false;
	return {
		follows: (runs: boolean) => {
			isRunning = runs;
			return last?.at;
		},
		forget: () => {
			last = null;
			turn += 1;
		},
		pulse: (held: Parameters<Pulsing>[0]) =>
			Effect.gen(function* () {
				const at = yield* Clock.currentTimeMillis;
				const { here, notices } = held;
				const isAway = here?._tag === 'Left' || (here?._tag === 'Edits' && here.hidden);
				if (notices || isAway || (isRunning && last && at - last.at < KEPT_FOR)) {
					const waiting = last?.waiting;
					return { ...(yield* pulse(held)), ...(waiting && { waiting }) };
				}
				const asked = turn;
				const answer = yield* pulse({ ...held, waiting: true });
				if (asked === turn) last = { at, waiting: answer.waiting };
				return answer;
			})
	};
};

export const untilNextRound = (asked: number, counted = asked) =>
	Math.max(SHORTEST_PAUSE, Math.min(asked, counted) + EACH_ROUND - asked);

export class ReadOwnWaiting extends Query.Service<ReadOwnWaiting>()('ui/ReadOwnWaiting', {
	success: Schema.Struct({ asks: Schema.Boolean, waiting: Schema.Array(Waiting) }),
	staleTime: 0,
	refetchInterval: (result) =>
		AsyncResult.isSuccess(result) && !result.value.asks ? undefined : EACH_ROUND
}) {}

export class RefreshWaiting extends Command.Service<RefreshWaiting>()('ui/RefreshWaiting', {}) {}

const isCountedHere = ({ resourceName, waits, lenses }: AnyResource, counted: readonly string[]) =>
	counted.includes(resourceName)
		? lenses.some((lens) => lens.waits && isOwn(lens))
		: hasWaiting({ waits, lenses });

export const ownWaiting = (resources: readonly AnyResource[], viewer: () => Viewer) =>
	ReadOwnWaiting.toLayer(
		Effect.gen(function* () {
			const { counted = [] } = Option.getOrElse(
				yield* Effect.serviceOption(PanelSource),
				(): PanelSources => ({})
			);
			const context = yield* Effect.context<Caller | SourceOf<string>>();
			const asked = resources.filter((resource) => isCountedHere(resource, counted));
			if (asked.length === 0) return () => Effect.succeed({ asks: false, waiting: [] });
			return () =>
				Effect.tryPromise(() => import('./own-waiting.ts')).pipe(
					Effect.flatMap(({ countOwn }) => countOwn(asked, counted, viewer())),
					Effect.provideContext(context),
					Effect.orElseSucceed(() => []),
					Effect.map((waiting) => ({ asks: true, waiting }))
				);
		})
	);
