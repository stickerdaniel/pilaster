import * as DateTime from 'effect/DateTime';
import type { HistoryEntry } from '#repo/core';
import type { Cell } from './paging.ts';

interface Recorded<Event> {
	readonly event: Event;
	readonly envelope: { readonly at: DateTime.Utc };
}

interface Signed {
	readonly by: { readonly name: string };
}

const changesBetween = (
	before: Readonly<Record<string, Cell>>,
	after: Readonly<Record<string, Cell>>
): HistoryEntry['changes'] =>
	Object.keys(after).flatMap((field) => {
		if (!(field in before)) return [];
		const [from = null, to = null] = [before[field], after[field]];
		return from === to ? [] : [{ field, before: from, after: to }];
	});

interface Reader<Event> {
	readonly sees: (event: Event) => boolean;
	readonly valuesOf: (event: Event) => Readonly<Record<string, Cell>>;
	readonly messageOf: (event: Event) => string | null;
}

export const historyOf = <Event extends Signed>(
	newestFirst: ReadonlyArray<Recorded<Event>>,
	{ sees, valuesOf, messageOf }: Reader<Event>
) => {
	const shownIn = (event: Event) => (sees(event) ? valuesOf(event) : {});
	return newestFirst.map(({ event, envelope }, index) => ({
		event,
		person: event.by.name,
		message: sees(event) ? messageOf(event) : null,
		changes: changesBetween(shownIn(newestFirst[index + 1]?.event ?? event), shownIn(event)),
		at: DateTime.toEpochMillis(envelope.at)
	}));
};
