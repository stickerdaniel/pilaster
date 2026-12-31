import * as Effect from 'effect/Effect';
import { mayHide, mayShow, type AnyResource } from '#repo/core/internal';
import { cellOf } from './paging.ts';
import { FieldUnseen } from './refusals.ts';
import { bySize, searchedIn } from './rows-in-order.ts';
import { withheldFrom, type AnyRecord, type AnySighted } from './sight.ts';
import type { Selection, Table } from './store.ts';

const MOST_OFFERED = 8;

interface Asked {
	readonly asker: unknown;
	readonly field: string;
	readonly term: string;
	readonly selection: Selection<AnyRecord>;
}

export const usedWordsOf = (
	table: Pick<Table<AnyRecord>, 'tally' | 'all'>,
	sighted: AnySighted,
	resource: AnyResource
) => {
	const { fields } = sighted.schema;

	const seenIn = ({ asker, field, term, selection }: Asked) =>
		Effect.map(table.all(selection), (rows) => {
			const found = rows.filter((row) => {
				const isFound = Object.values(searchedIn(fields, row, field)).some((text) =>
					text.includes(term)
				);
				return isFound && !withheldFrom(sighted, asker, row).includes(field);
			});
			const groups = Array.from(
				Map.groupBy(found, (row) => cellOf(row, field)),
				([value, { length: count }]) => ({ value, count, held: 0, sum: 0 })
			);
			return groups.sort(bySize()).slice(0, MOST_OFFERED);
		});

	return Effect.fn(function* (asked: Asked) {
		const { asker, field, term, selection } = asked;
		if (!mayShow(resource, asker)(field)) return yield* new FieldUnseen({ field });
		if (term === '') return { entries: [], complete: false };
		const parts = mayHide(resource, asker)(field)
			? yield* seenIn(asked)
			: (yield* table.tally(
					{ ...selection, contains: { [field]: [{ contains: term }] } },
					field,
					MOST_OFFERED
				)).parts;
		return {
			entries: parts.map(({ value }) => ({ id: String(value), label: String(value) })),
			complete: false
		};
	});
};
