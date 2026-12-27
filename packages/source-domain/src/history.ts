import * as DateTime from 'effect/DateTime';
import * as Equal from 'effect/Equal';
import type { HistoryEntry } from '#repo/core/internal';

export type Past = HistoryEntry['changes'][number]['before'];

interface Recorded<Event> {
	readonly event: Event;
	readonly envelope: { readonly at: DateTime.Utc };
}

interface Signed {
	readonly by: { readonly name: string };
}

interface Reader<Event> {
	readonly sees: (event: Event) => boolean;
	readonly valuesOf: (event: Event) => Readonly<Record<string, Past>>;
	readonly nameIn: (event: Event, field: string) => string | undefined;
	readonly messageOf: (event: Event) => string | null;
}

export const historyOf = <Event extends Signed>(
	newestFirst: ReadonlyArray<Recorded<Event>>,
	{ sees, valuesOf, nameIn, messageOf }: Reader<Event>
) => {
	const shownIn = (event: Event) => (sees(event) ? valuesOf(event) : {});
	const changesBetween = (before: Event, after: Event): HistoryEntry['changes'] => {
		const earlier = shownIn(before);
		return Object.entries(shownIn(after)).flatMap(([field, value]) => {
			const former = earlier[field];
			return former === undefined || Equal.equals(former, value)
				? []
				: [
						{
							field,
							before: nameIn(before, field) ?? former,
							after: nameIn(after, field) ?? value
						}
					];
		});
	};
	return newestFirst.map(({ event, envelope }, index) => ({
		event,
		person: event.by.name,
		message: sees(event) ? messageOf(event) : null,
		changes: changesBetween(newestFirst[index + 1]?.event ?? event, event),
		at: DateTime.toEpochMillis(envelope.at)
	}));
};
