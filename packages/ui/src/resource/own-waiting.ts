import * as Effect from 'effect/Effect';
import {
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

export const countOwn = Effect.fnUntraced(function* (
	resources: readonly AnyResource[],
	counted: readonly string[],
	viewer: Viewer
) {
	const { whileSignedIn } = yield* Caller;
	const found = yield* Effect.forEach(
		resources
			.flatMap((resource) => ownIn(resource, counted.includes(resource.resourceName)))
			.filter(({ isFor }) => isFor(viewer)),
		({ told, list, filters, lens }) =>
			Effect.flatMap(sourceServiceOf<AnyResource>(list), (source) =>
				whileSignedIn(source.total({ search: '', filters, ...(lens !== undefined && { lens }) }))
			).pipe(
				Effect.timeout(LONGEST_WAIT),
				Effect.map((count) => [{ ...told, count: Math.min(count, MOST_COUNTED) }]),
				Effect.orElseSucceed(() => [])
			),
		{ concurrency: 'unbounded' }
	);
	return found.flat();
});
