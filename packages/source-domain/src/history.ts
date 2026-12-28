import * as DateTime from 'effect/DateTime';
import * as Equal from 'effect/Equal';
import type { HistoryEntry } from '#repo/core/internal';

export type Changes = HistoryEntry['changes'];
export type Past = Changes[number]['before'];

interface Recorded<Event> {
	readonly event: Event;
	readonly envelope: { readonly at: DateTime.Utc };
}

interface Signed {
	readonly by: { readonly name: string };
}

interface Seen<Event> {
	readonly sees: (event: Event) => boolean;
	readonly messageOf: (event: Event) => string | null;
}

interface Reader<Event> extends Seen<Event> {
	readonly valuesOf: (event: Event) => Readonly<Record<string, Past>>;
	readonly nameIn: (event: Event, field: string) => Past | undefined;
}

export const entriesOf = <Event extends Signed>(
	newestFirst: ReadonlyArray<Recorded<Event>>,
	{ sees, messageOf }: Seen<Event>,
	changesBetween: (before: Event, after: Event) => Changes
) =>
	newestFirst.map(({ event, envelope }, index) => {
		const former = newestFirst[index + 1]?.event ?? event;
		return {
			event,
			person: event.by.name,
			message: sees(event) ? messageOf(event) : null,
			changes: sees(former) && sees(event) ? changesBetween(former, event) : [],
			at: DateTime.toEpochMillis(envelope.at)
		};
	});

export const historyOf = <Event extends Signed>(
	newestFirst: ReadonlyArray<Recorded<Event>>,
	{ valuesOf, nameIn, ...seen }: Reader<Event>
) =>
	entriesOf(newestFirst, seen, (before, after) => {
		const earlier = valuesOf(before);
		return Object.entries(valuesOf(after)).flatMap(([field, value]) => {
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
	});
