import * as Record from 'effect/Record';
import type * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { differencesIn } from '#repo/core/internal';
import type { Changes, Past } from './history.ts';

type Values = { readonly [field: string]: unknown };

interface Teller<Event> {
	readonly valuesOf: (event: Event) => Values;
	readonly told: (event: Event, field: string, value: unknown) => Past;
	readonly titleOf: (list: string, part: Values) => Past;
}

export const changesWith =
	<Event>(fields: Schema.Struct.Fields, { valuesOf, told, titleOf }: Teller<Event>) =>
	(before: Event | undefined, after: Event): Changes => {
		const later = valuesOf(after);
		const earlier =
			before === undefined ? Record.map(later, (): unknown => null) : valuesOf(before);
		const compared = Object.keys(later).filter((field) => field in earlier);
		return differencesIn(Struct.pick(fields, compared), earlier, later).map((difference) => {
			const { path, field, part } = difference;
			const values = {
				before: before === undefined ? null : told(before, field, difference.before),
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
