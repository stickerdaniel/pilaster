import * as Effect from 'effect/Effect';
import { NOBODY, SHOWN_FOR, type HereWord } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { toldTo } from './here-rows.ts';
import type { Listed } from './origin.ts';
import { readerOf, type Log, type Person } from './reader.ts';
import { openHereRows } from './store.ts';

const HIDDEN_FOR = 150;

export interface Reading {
	readonly listed: Listed;
	readonly log: Log<string>;
}

export const whoIsHere = Effect.fnUntraced(function* (
	{ holds }: Pick<Setup<never, never>, 'holds'>,
	readings: ReadonlyMap<string, Reading>
) {
	const rows = yield* openHereRows;
	const readers = new Map(
		yield* Effect.forEach(readings, ([name, { listed, log }]) =>
			Effect.map(
				readerOf({ holds }, listed, log),
				({ titles }) => [name, { listed, titles }] as const
			)
		)
	);

	return Effect.fn(function* (person: Person, word: HereWord) {
		const { resource, id } = word;
		const place = { person: person.id, tab: word._tag === 'Reads' ? '' : word.tab, resource, id };
		if (word._tag === 'Left') {
			yield* rows.leave(place);
			return undefined;
		}
		const asked = readers.get(resource);
		if (!asked) return undefined;
		const seen = yield* asked
			.titles(person, { ids: [id] })
			.pipe(Effect.catchTag('RightMissing', () => Effect.succeed([])));
		const { update } = asked.listed.resource();
		if (word._tag === 'Edits') {
			const mayEdit = seen.length > 0 && update && holds(person as never)(update.right);
			yield* mayEdit
				? rows.edit({ ...place, name: person.name }, word.hidden ? HIDDEN_FOR : SHOWN_FOR)
				: rows.leave(place);
		}
		return seen.length > 0 ? toldTo(place, yield* rows.editors(place)) : NOBODY;
	});
});
