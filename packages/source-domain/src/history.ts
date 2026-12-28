import * as DateTime from 'effect/DateTime';
import * as Equal from 'effect/Equal';
import type * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { differencesIn, type HistoryEntry } from '#repo/core/internal';

type Changes = HistoryEntry['changes'];
export type Past = Changes[number]['before'];
type Values = Readonly<Record<string, unknown>>;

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

interface Teller<Event> {
	readonly valuesOf: (event: Event) => Values;
	readonly told: (event: Event, field: string, value: unknown) => Past;
	readonly titleOf: (list: string, part: Values) => Past;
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

export const changesWith =
	<Event>(fields: Schema.Struct.Fields, { valuesOf, told, titleOf }: Teller<Event>) =>
	(before: Event, after: Event): Changes => {
		const [earlier, later] = [valuesOf(before), valuesOf(after)];
		const compared = Object.keys(later).filter((field) => field in earlier);
		return differencesIn(Struct.pick(fields, compared), earlier, later).map((difference) => {
			const { path, field, part } = difference;
			const values = {
				before: told(before, field, difference.before),
				after: told(after, field, difference.after)
			};
			const named = part?.before ?? part?.after;
			if (!part || !named) return { field: path, ...values };
			const [list = field] = field.split('.');
			const title = titleOf(list, named);
			if (part.before && part.after) return { field: path, part: title, ...values };
			return {
				field: path,
				part: title,
				before: part.before ? (title ?? '') : null,
				after: part.after ? (title ?? '') : null
			};
		});
	};
