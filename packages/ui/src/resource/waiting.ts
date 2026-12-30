import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Query } from 'effect/ui';
import {
	isOwn,
	lensOn,
	mayRead,
	mayUse,
	MOST_COUNTED,
	PanelSource,
	sourceServiceOf,
	tellsWaiting,
	Waiting,
	type AnyResource,
	type Counting,
	type PanelSources,
	type Pulse,
	type Viewer
} from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';

const EACH_ROUND = 30_000;
const SHORTEST_PAUSE = 2000;
const LONGEST_WAIT = '5 seconds';
const KEPT_FOR = 25_000;

type Pulsing = NonNullable<PanelSources['pulse']>;

export const hasWaiting = ({ waits, lenses }: AnyResource) =>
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
				const isHidden = held.here?._tag === 'Edits' && held.here.hidden;
				if (isHidden || (isRunning && last && at - last.at < KEPT_FOR)) {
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

export class RefreshWaiting extends Command.Service<RefreshWaiting>()('ui/RefreshWaiting', {
	args: { resource: Schema.String }
}) {}

interface OwnCount {
	readonly told: Omit<Waiting, 'count'>;
	readonly list: AnyResource;
	readonly filters: Counting<AnyResource>['filters'];
	readonly lens?: string;
	readonly isFor: (viewer: Viewer) => boolean;
}

const ownIn = (resource: AnyResource, isCounted: boolean): readonly OwnCount[] => {
	const { resourceName, waits, lenses } = resource;
	return [
		...(waits && !isCounted
			? [
					{
						told: { resource: resourceName },
						list: resource,
						filters: Object.fromEntries(
							Object.entries(waits).map(([field, value]) => [field, [value]])
						),
						isFor: (viewer: Viewer) => tellsWaiting(resource, viewer)
					}
				]
			: []),
		...lenses
			.filter((lens) => lens.waits && (isOwn(lens) || !isCounted))
			.map((lens) => ({
				told: { resource: resourceName, lens: lens.lensId },
				list: isOwn(lens) ? lensOn(resource, lens) : resource,
				filters: {},
				...(!isOwn(lens) && { lens: lens.lensId }),
				isFor: (viewer: Viewer) =>
					mayRead(resource, 'list', viewer.holds) && mayUse(resource, lens, viewer)
			}))
	];
};

export const ownWaiting = (resources: readonly AnyResource[], viewer: () => Viewer) =>
	ReadOwnWaiting.toLayer(
		Effect.gen(function* () {
			const { counted = [] } = Option.getOrElse(
				yield* Effect.serviceOption(PanelSource),
				(): PanelSources => ({})
			);
			const { whileSignedIn } = yield* Caller;
			const asked = yield* Effect.forEach(
				resources.flatMap((resource) => ownIn(resource, counted.includes(resource.resourceName))),
				({ list, ...each }) =>
					Effect.map(sourceServiceOf<AnyResource>(list), (source) => ({ ...each, source }))
			);
			return () =>
				Effect.map(
					Effect.forEach(
						asked.filter(({ isFor }) => isFor(viewer())),
						({ told, source, filters, lens }) =>
							whileSignedIn(
								source.total({ search: '', filters, ...(lens !== undefined && { lens }) })
							).pipe(
								Effect.timeout(LONGEST_WAIT),
								Effect.map((count) => [{ ...told, count: Math.min(count, MOST_COUNTED) }]),
								Effect.orElseSucceed(() => [])
							),
						{ concurrency: 'unbounded' }
					),
					(found) => ({ asks: asked.length > 0, waiting: found.flat() })
				);
		})
	);
