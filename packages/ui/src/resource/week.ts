import * as Effect from 'effect/Effect';
import type * as Admin from '#repo/core/internal';

const PAGE = 100;
const PAGES = 10;

export interface Asked {
	readonly from: number;
	readonly to: number;
	readonly beside: ReadonlyArray<string | null> | null;
}

type Values = Readonly<Record<string, unknown>>;

const strayIn = (
	{ start, end, where }: Admin.Calendar,
	{ from, to }: Asked,
	rows: ReadonlyArray<{ readonly record: Values }>
) => {
	if (rows.some(({ record }) => Number(record[start]) >= to)) return start;
	if (rows.some(({ record }) => Number(record[end]) <= from)) return end;
	return Object.keys(where).find((field) =>
		rows.some(({ record }) => !where[field]?.includes(record[field]))
	);
};

export const readWeek = Effect.fnUntraced(function* <R extends Admin.AnyResource, E, S>(
	resource: R,
	asked: Asked,
	list: (listing: Admin.Listing<R>, after: string | null) => Effect.Effect<Admin.RowsPage<R>, E, S>
) {
	const { resourceName, calendar } = resource;
	if (!calendar) return yield* Effect.die(new Error(`${resourceName} has no calendar`));
	const { start, end, beside, where } = calendar;
	const listing = {
		search: '',
		filters: {
			...where,
			[start]: [{ to: asked.to - 1 }],
			[end]: [{ from: asked.from + 1 }],
			...(beside && asked.beside && { [beside]: asked.beside })
		},
		sort: { by: end, descending: false },
		take: PAGE
	} as unknown as Admin.Listing<R>;
	const rows = new Map<string, Admin.Row<R>>();
	let after: string | null = null;
	for (let page = 0; page < PAGES; page += 1) {
		const { entries, next }: Admin.RowsPage<R> = yield* list(listing, after);
		const stray = strayIn(calendar, asked, entries as never);
		if (stray !== undefined)
			return yield* Effect.die(
				new Error(`The source of ${resourceName} ignores the filter ${stray}`)
			);
		for (const row of entries) rows.set((row.record as { readonly id: string }).id, row);
		after = next;
		if (after === null) break;
	}
	return { entries: [...rows.values()], more: after !== null };
});
