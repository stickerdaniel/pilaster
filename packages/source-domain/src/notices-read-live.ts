import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { mayRead, mayUse, type NoticeOpens, type Notices, type Right } from '#repo/core/internal';
import { afterOf, type MarksOfPerson } from './notice-marks.ts';
import type { Audience } from './notice-keys.ts';
import type { HeldNotice, Opens } from './notice-rows.ts';
import { rightsOf, type Readings } from './notices-live.ts';
import { readerOf, type Person } from './reader.ts';
import { RunPace } from './run-live.ts';
import { openNoticeRows } from './store.ts';

const NEWEST = 1000;
const MOST_COUNTED = 100;

type Holds = (person: never) => (right: Right) => boolean;

const wordOf = (opens: Opens): NoticeOpens =>
	'id' in opens ? { resourceName: opens.resourceName, id: opens.id } : opens;

export const noticesFor = Effect.fnUntraced(function* (
	{ session, holds }: { readonly session: Right; readonly holds: Holds },
	{ Store }: Pick<MarksOfPerson, 'Store'>,
	readings: Readings
) {
	const rows = yield* openNoticeRows;
	const marks = yield* Store;
	const { kept } = yield* RunPace;
	const rights = [...rightsOf(session, readings).values()];
	const readers = new Map(
		yield* Effect.forEach(readings, ([name, { listed, log }]) =>
			Effect.map(
				readerOf({ holds }, listed, log),
				({ inSight }) => [name, { resource: listed.resource(), inSight }] as const
			)
		)
	);

	const inSightOf = Effect.fnUntraced(function* (
		person: Person,
		notices: readonly HeldNotice[],
		now: number
	) {
		const holdsRight = holds(person as never);
		const asked = Map.groupBy(
			notices.flatMap(({ opens }) => (opens && 'id' in opens ? [opens] : [])),
			({ resourceName }) => resourceName
		);
		const seen = new Map(
			yield* Effect.forEach(asked, ([name, opened]) =>
				(
					readers.get(name)?.inSight(person, [...new Set(opened.map(({ id }) => id))]) ??
					Effect.succeed([])
				).pipe(
					Effect.catchTag('RightMissing', () => Effect.succeed([])),
					Effect.map((ids) => [name, new Set<string>(ids)] as const)
				)
			)
		);
		return ({ opens }: HeldNotice) => {
			if (!opens || 'page' in opens || 'run' in opens) return true;
			const { resourceName } = opens;
			const resource = readers.get(resourceName)?.resource;
			if ('id' in opens)
				return resource ? seen.get(resourceName)?.has(opens.id) === true : opens.unchecked === true;
			const lens = resource?.lenses.find(({ lensId }) => lensId === opens.lens);
			return (
				resource !== undefined &&
				lens !== undefined &&
				mayRead(resource, 'list', holdsRight) &&
				mayUse(resource, lens, { person, holds: holdsRight, now })
			);
		};
	});

	return Effect.fn(function* (person: Person, isListed: boolean) {
		const now = yield* Clock.currentTimeMillis;
		const marked = yield* marks.get(person.id);
		const read = new Set([...marked.person.read, ...marked.right.read]);
		const butOf = (audience: Audience) => ({
			after: afterOf(audience, marked[audience], now),
			without: marked[audience].removed
		});
		const newest = yield* rows.newest({
			person: person.id,
			rights: rights.filter(holds(person as never)).map(({ key }) => key),
			but: { person: butOf('person'), right: butOf('right') },
			take: NEWEST
		});
		const left = isListed ? newest : newest.filter(({ key }) => !read.has(key));
		const isSeen = yield* inSightOf(person, left, now);
		const seen = left.filter(isSeen).map(({ key, at, text, opens }) => {
			const isOpen = opens && !('run' in opens && at + kept <= now);
			return { key, at, text, ...(isOpen && { opens: wordOf(opens) }), isUnread: !read.has(key) };
		});
		return {
			unread: Math.min(seen.filter(({ isUnread }) => isUnread).length, MOST_COUNTED),
			...(isListed && { list: seen })
		} satisfies Notices;
	});
});
