import * as Effect from 'effect/Effect';
import { mayHide, type AnyResource } from '#repo/core/internal';
import { FieldUnseen } from './refusals.ts';
import type { AnyRecord } from './sight.ts';
import type { Selection, Table } from './store.ts';

const MOST_OFFERED = 8;

export const usedWordsOf = (table: Pick<Table<AnyRecord>, 'tally'>, resource: AnyResource) =>
	Effect.fn(function* ({
		asker,
		field,
		term,
		selection
	}: {
		readonly asker: unknown;
		readonly field: string;
		readonly term: string;
		readonly selection: Selection<AnyRecord>;
	}) {
		if (mayHide(resource, asker)(field)) return yield* new FieldUnseen({ field });
		if (term === '') return { entries: [], complete: false };
		const { parts } = yield* table.tally(
			{ ...selection, contains: { [field]: [{ contains: term }] } },
			field,
			MOST_OFFERED
		);
		return {
			entries: parts.map(({ value }) => ({ id: String(value), label: String(value) })),
			complete: false
		};
	});
