import * as Effect from 'effect/Effect';
import * as Record from 'effect/Record';
import {
	Behind,
	isOwn,
	lensOn,
	mayRead,
	mayUse,
	MOST_COUNTED,
	sourceServiceOf,
	tellsWaiting,
	type AnyResource,
	type Counting,
	type Viewer,
	type Waiting
} from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';

const LONGEST_WAIT = '5 seconds';

interface OwnCount {
	readonly told: Omit<Waiting, 'count'>;
	readonly list: AnyResource;
	readonly filters: Counting<AnyResource>['filters'];
	readonly lens?: string;
	readonly isFor: (viewer: Viewer) => boolean;
}

export const ownIn = (resource: AnyResource, isCounted: boolean): readonly OwnCount[] => {
	const { resourceName: name, waits, lenses } = resource;
	return [
		...(waits && !isCounted
			? [
					{
						told: { resource: name },
						list: resource,
						filters: Record.map(waits, (value) => [value]),
						isFor: (viewer: Viewer) => tellsWaiting(resource, viewer)
					}
				]
			: []),
		...lenses
			.filter((lens) => lens.waits && (isOwn(lens) || !isCounted))
			.map((lens) => ({
				told: { resource: name, lens: lens.lensId },
				list: isOwn(lens) ? lensOn(resource, lens) : resource,
				filters: {},
				...(!isOwn(lens) && { lens: lens.lensId }),
				isFor: (viewer: Viewer) =>
					mayRead(resource, 'list', viewer.holds) && mayUse(resource, lens, viewer)
			}))
	];
};

export const countOwn = Effect.fnUntraced(function* (own: readonly OwnCount[], viewer: Viewer) {
	const { whileSignedIn } = yield* Caller;
	const found = yield* Effect.forEach(
		own.filter(({ isFor }) => isFor(viewer)),
		({ told, list, filters, lens }) =>
			Effect.flatMap(sourceServiceOf<AnyResource>(list), (source) =>
				whileSignedIn(source.total({ search: '', filters, ...(lens !== undefined && { lens }) }))
			).pipe(
				Effect.provideService(Behind, () => {}),
				Effect.timeout(LONGEST_WAIT),
				Effect.map((count) => [{ ...told, count: Math.min(count, MOST_COUNTED) }]),
				Effect.orElseSucceed(() => [])
			),
		{ concurrency: 'unbounded' }
	);
	return found.flat();
});
