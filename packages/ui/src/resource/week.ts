import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import { Query } from 'effect/ui';
import type * as Admin from '#repo/core/internal';
import { Caller } from '../session/sessions.ts';
import {
	failureSchema,
	MINUTE,
	queriesOf,
	readTimed,
	rereadByConditions,
	rereadWith,
	rowFields,
	timed,
	Timed,
	timeOf,
	type Asks
} from './resource-queries.ts';

const PAGE = 100;
const PAGES = 10;

const Asked = {
	from: Schema.Number,
	to: Schema.Number,
	beside: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.String)))
};
export type AskedWeek = Schema.Struct<typeof Asked>['Type'];

type Values = Readonly<Record<string, unknown>>;

const strayIn = (
	{ start, end, where }: Admin.Calendar,
	{ from, to }: AskedWeek,
	rows: ReadonlyArray<{ readonly record: Values }>
) => {
	if (rows.some(({ record }) => Number(record[start]) >= to)) return start;
	if (rows.some(({ record }) => Number(record[end]) <= from)) return end;
	return Object.keys(where).find((field) =>
		rows.some(({ record }) => !where[field]?.includes(record[field]))
	);
};

const readWeek = Effect.fnUntraced(function* <R extends Admin.AnyResource, E, S>(
	resource: R,
	asked: AskedWeek,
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

const buildWeeks = <R extends Admin.AnyResource>(resource: R) => {
	const ReadWeek = Query.Service<Asks<R, 'ReadWeek'>>()(
		`${resource.resourceName as R['resourceName']}/ReadWeek`,
		{
			args: Asked,
			success: Schema.Struct({
				entries: Schema.Array(Schema.Struct(rowFields(resource))),
				more: Schema.Boolean,
				...Timed
			}) as unknown as Schema.Codec<
				{ readonly entries: ReadonlyArray<Admin.Row<R>>; readonly more: boolean } & Timed,
				unknown
			>,
			error: failureSchema(resource, 'list') as unknown as Schema.Codec<
				Admin.ListFailure<R>,
				unknown
			>,
			...timed
		}
	);
	rereadWith(resource, ReadWeek);
	rereadByConditions(resource, [ReadWeek]);
	const { Source } = queriesOf(resource);
	const layer = ReadWeek.toLayer(
		Effect.gen(function* () {
			const source = yield* Source;
			const { whileSignedIn } = yield* Caller;
			return (asked) =>
				Effect.map(
					readTimed(
						readWeek(resource, asked, (listing, after) =>
							whileSignedIn(source.list(listing, after))
						),
						({ entries }) => timeOf(entries, MINUTE)
					),
					({ answer, time }) => ({ ...answer, ...time })
				);
		})
	);
	return { ReadWeek, layer };
};

const built = memoize((resource: Admin.AnyResource) => buildWeeks(resource));

export const weeksOf = <R extends Admin.AnyResource>(resource: R) =>
	built(resource) as unknown as ReturnType<typeof buildWeeks<R>>;
