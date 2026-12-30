import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { mayRead, type LinkPage } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { linkedPastOf } from './linked-past.ts';
import { referencesOf } from './origin.ts';
import { readerOf, type Person } from './reader.ts';
import { CursorRefused } from './refusals.ts';
import type { Searched } from './search.ts';

const TAKEN = 25;

const Places = Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String)));
const readPlaces = Schema.decodeUnknownEffect(Places);

export const linkedPastLive = (
	{ person: asker, holds }: Setup<never, never>,
	PilasterLinkPast: ReturnType<ReturnType<typeof linkedPastOf>>,
	links: readonly Searched[]
) =>
	PilasterLinkPast.toLayer(
		Effect.gen(function* () {
			const opened = yield* Effect.forEach(links, ({ listed, log }) =>
				Effect.map(readerOf({ holds }, listed, log), ({ past }) =>
					past
						? [
								{
									listed,
									past,
									targets: referencesOf(listed).flatMap(({ field, target }) =>
										listed.origin.link?.between.includes(field) ? [target] : []
									)
								}
							]
						: []
				)
			);
			const kinds = opened.flat();

			return Effect.fn(function* ({
				resource,
				id,
				after
			}: {
				readonly resource: string;
				readonly id: string;
				readonly after: string | null;
			}) {
				const person = yield* asker as unknown as Context.Key<never, Person>;
				const holdsRight = holds(person as never);
				const places =
					after === null
						? undefined
						: yield* Effect.mapError(readPlaces(after), () => new CursorRefused());
				const asked = kinds.flatMap(({ listed, past, targets }) => {
					const at = targets.find(({ resourceName }) => resourceName === resource);
					const name = listed.resourceName;
					const isOpen =
						mayRead(listed.resource(), 'list', holdsRight) &&
						mayRead(listed.resource(), 'record', holdsRight);
					return at && isOpen && (!places || name in places)
						? [{ name, past, at, from: places?.[name] ?? null }]
						: [];
				});
				const found = yield* Effect.forEach(
					asked,
					({ name, past, at, from }) =>
						Effect.map(past(person, { at, id, after: from, take: TAKEN }), (page) => ({
							...page,
							name,
							from
						})),
					{ concurrency: 'unbounded' }
				);
				const merged = found
					.flatMap(({ name, entries }) => entries.map((each) => ({ name, ...each })))
					.sort((a, b) => b.entry.at - a.entry.at)
					.slice(0, TAKEN);
				const left = found.flatMap(({ name, entries, next, from }) => {
					const taken = merged.filter((each) => each.name === name);
					const isDone = taken.length === entries.length;
					if (isDone) return next === null ? [] : [[name, next] as const];
					return [[name, taken.at(-1)?.cursor ?? from] as const];
				});
				return {
					entries: merged.map(({ entry }) => entry),
					next: left.length === 0 ? null : JSON.stringify(Object.fromEntries(left))
				} satisfies LinkPage;
			});
		}) as never
	);
