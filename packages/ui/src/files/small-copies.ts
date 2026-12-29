import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Request from 'effect/Request';
import * as RequestResolver from 'effect/RequestResolver';
import type { FileFailure } from '#repo/core/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import { filesOf, type Whole } from './source-files.ts';
import type { AsksSource } from './uploads.ts';

const AT_ONCE = 100;
const TOGETHER = '20 millis';

class SmallCopy extends Request.TaggedClass('SmallCopy')<
	{ readonly source: object; readonly id: string; readonly key: string },
	string | null,
	FileFailure,
	AsksSource
> {}

export const smallCopiesOf = (kit: Whole) => {
	const { Holds } = queriesOf(kit.whole);
	const ask = filesOf(kit);
	const together = RequestResolver.makeGrouped<SmallCopy, object>({
		key: ({ request }) => request.source,
		resolver: (entries) =>
			ask(({ pictures }) =>
				pictures
					? pictures(entries.map(({ request: { id, key } }) => ({ id, key })))
					: Effect.succeed([])
			).pipe(
				Effect.provideContext(entries[0].context),
				Effect.map((found) => {
					const addresses = new Map(found.map(({ key, address }) => [key, address]));
					for (const entry of entries)
						entry.completeUnsafe(Exit.succeed(addresses.get(entry.request.key) ?? null));
				})
			)
	}).pipe(RequestResolver.setDelay(TOGETHER), RequestResolver.batchN(AT_ONCE));
	return (id: string, key: string) =>
		Effect.flatMap(Effect.flatten(Holds), ({ source }) =>
			Effect.request(new SmallCopy({ source, id, key }), together)
		);
};
