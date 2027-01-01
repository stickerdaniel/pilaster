import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import {
	ARCHIVED_AT,
	cell,
	countedForEach,
	orderOf,
	showsArchived,
	sourceServiceOf,
	type AnyResource,
	type Counted,
	type ExportAsked,
	type ExportRow,
	type SourceOf,
	type SortPlace
} from '#repo/core/internal';
import { toInput, yesOrNo } from '#repo/fields/internal';
import { LateCalls } from '../resource/panel-queries.ts';
import { ARCHIVED_BY } from './archive.ts';
import { cellsIn, titlesIn, writesComma, type Written } from './cell-text.ts';
import { MOST_EXPORTED, type Exporting, type ExportStands, type ExportStep } from './exporting.ts';
import type { Kit } from './kit.ts';
import { pathOf } from './routes.ts';
import type { RowTrend } from './row-trends.ts';
import { END, MARK, save } from './save-file.ts';

const ID = 'id';

interface Line extends SortPlace {
	readonly line: string;
}

export interface WriterOptions {
	readonly hasComma?: boolean;
	readonly asksForId?: boolean;
	readonly descending: boolean;
}

export const writerOf = (
	columns: readonly Written[],
	{ hasComma = writesComma(), asksForId = false, descending }: WriterOptions
) => {
	const separator = hasComma ? ';' : ',';
	const shown = asksForId ? columns.filter(({ id }) => id !== ID) : columns;
	const head = [...(asksForId ? ['ID'] : []), ...shown.flatMap(titlesIn)];
	const lines: Line[] = [];
	return {
		add: (rows: readonly ExportRow[]) => {
			for (const { record, labels, place } of rows) {
				const id = String(record[ID] ?? '');
				const cells = shown.flatMap((field) =>
					cellsIn(field, { value: record[field.id], label: labels[field.id] }, hasComma)
				);
				const line = [...(asksForId ? [cell(id)] : []), ...cells].join(separator);
				lines.push({ value: place, id, line: `${line}${END}` });
			}
			return lines.length;
		},
		file: (): readonly string[] => [
			`${MARK}${head.map(cell).join(separator)}${END}`,
			...lines.sort(orderOf(descending)).map(({ line }) => line)
		]
	};
};

type Stopped = Extract<ExportStands, { readonly _tag: 'Stopped' }>;
const stopped = (why: Stopped['why'], field?: string): Stopped => ({ _tag: 'Stopped', why, field });

const ANSWERED_WITHIN = '30 seconds';
const UNTIL_LISTED = { times: 6, schedule: Schedule.spaced('1 second') };
const Refusal = Schema.Struct({
	rejection: Schema.Struct({ _tag: Schema.String, field: Schema.optionalKey(Schema.String) })
});

const whyOf = (failure: { readonly _tag: string }) => {
	if (failure._tag === 'Denied') return stopped('right');
	if (failure._tag !== 'Rejected') return stopped('unanswered');
	const refusal = Option.getOrUndefined(Schema.decodeUnknownOption(Refusal)(failure))?.rejection;
	if (refusal?._tag === 'ListFilling') return stopped('filling');
	return refusal?.field === undefined ? stopped('lens') : stopped('field', refusal.field);
};

const patiently = <A>(call: Effect.Effect<A, { readonly _tag: string }>) =>
	call.pipe(
		Effect.timeoutOrElse({
			duration: ANSWERED_WITHIN,
			orElse: () => Effect.fail({ _tag: 'Unknown' })
		}),
		Effect.retry({ while: ({ _tag }) => _tag === 'TimedOut', ...UNTIL_LISTED }),
		Effect.retry({
			while: ({ _tag }) => _tag === 'Unknown',
			times: 3,
			schedule: Schedule.exponential('1 second')
		})
	);

const asking = Effect.map(LateCalls, ({ exported, whileSignedIn }) =>
	Effect.fnUntraced(function* ({ exports }: AnyResource, asked: ExportAsked) {
		if (!exported || !exports) return yield* Effect.fail(stopped('unanswered'));
		return yield* Effect.mapError(whileSignedIn(patiently(exported(exports, asked))), whyOf);
	})
);

const numberOf = ({ id, title, as }: RowTrend): Written => ({
	id,
	title,
	kind: as ?? 'number',
	texts: [],
	text: ({ value }) => (typeof value === 'boolean' ? yesOrNo(value) : '')
});

const wholeFor = ({ each, ...counted }: Counted<AnyResource>): Counted<AnyResource> => ({
	...counted,
	...(each && { each: { ...each, isWhole: true } })
});

const counting = (numbers: readonly RowTrend[]) =>
	Effect.map(
		Effect.zip(
			LateCalls,
			Effect.forEach(numbers, (number) =>
				Effect.map(sourceServiceOf<AnyResource>(number.metric.of), (source) => ({
					...number,
					source
				}))
			)
		),
		([{ whileSignedIn }, asked]) =>
			Effect.fnUntraced(function* (rows: readonly ExportRow[]) {
				const ids = rows.map(({ record }) => String(record[ID]));
				if (ids.length === 0) return rows;
				const found = yield* Effect.forEach(
					asked,
					Effect.fnUntraced(function* ({ id, metric, through, as, source }) {
						const tally = source.tally?.(wholeFor(countedForEach(metric, through, ids)));
						const answer =
							tally &&
							(yield* whileSignedIn(patiently(tally)).pipe(
								Effect.mapError((failure) => {
									const stop = whyOf(failure);
									return ['unanswered', 'filling'].includes(stop.why) ? stop : stopped('field', id);
								})
							));
						if (!answer?.each) return yield* Effect.fail(stopped('unanswered'));
						const numberIn = new Map(answer.each.map((row) => [row.id, row.now]));
						return (row: string) => {
							const number = numberIn.get(row) ?? 0;
							return [id, as ? number > 0 : number] as const;
						};
					}),
					{ concurrency: 'unbounded' }
				);
				return rows.map(({ record, ...row }) => ({
					...row,
					record: {
						...record,
						...Object.fromEntries(found.map((of) => of(String(record[ID]))))
					}
				}));
			})
	);

const numbersIn = ({ trends }: Kit, columns: readonly string[]) =>
	trends.filter(({ id, metric }) => metric.period === undefined && columns.includes(id));

const columnsIn = (
	kit: Kit,
	person: string,
	shown: readonly string[],
	{ filters }: Exporting['listing']
) => {
	const isStamped =
		showsArchived(filters) &&
		shown[1] === ARCHIVED_AT &&
		!shown.includes(ARCHIVED_BY) &&
		kit.mayShow(person)(ARCHIVED_BY);
	return shown
		.toSpliced(2, 0, ...(isStamped ? [ARCHIVED_BY] : []))
		.filter((id) =>
			id in kit.resource.schema.fields
				? kit.field(id).kind !== 'secret'
				: numbersIn(kit, [id]).length > 0
		);
};

export const exportedFrom = (
	kit: Kit | undefined,
	{ person, columns: shown, listing }: Exporting
): Stream.Stream<ExportStep, never, LateCalls | SourceOf<string>> => {
	if (!kit) return Stream.succeed({ done: 0, stands: stopped('unmade') });
	const { resource } = kit;
	const columns = columnsIn(kit, person, shown, listing);
	const numbers = numbersIn(kit, columns);
	const fields = columns.flatMap((id) => (id in resource.schema.fields ? [kit.field(id)] : []));
	const asked = { ...Struct.omit(listing, ['take']), fields: fields.map(({ id }) => id) };
	const { lens = resource.resourceName } = listing;
	let done = 0;
	const step = (tag: 'Working' | 'Saved'): ExportStep => ({ done, stands: { _tag: tag } });
	const load = Effect.tryPromise({
		try: () => kit.load(fields.flatMap(({ id, texts }) => [id, ...texts.map(({ id }) => id)])),
		catch: () => stopped('unmade')
	});
	const pages = Effect.map(Effect.all([asking, counting(numbers), load]), ([ask, count]) => {
		const all: readonly Written[] = [...fields, ...numbers.map(numberOf)];
		const written = columns.flatMap((id) => all.find((column) => column.id === id) ?? []);
		const writer = writerOf(written, {
			asksForId: resource.imports !== undefined,
			descending: listing.sort.descending
		});
		const from = (after: string | null): Stream.Stream<ExportStep, Stopped> =>
			Stream.unwrap(
				Effect.gen(function* () {
					const { rows: read, next } = yield* ask(resource, { ...asked, after });
					const rows = yield* count(read);
					done = yield* Effect.try({ try: () => writer.add(rows), catch: () => stopped('unmade') });
					if (done > MOST_EXPORTED) return yield* Effect.fail(stopped('most'));
					if (next !== null)
						return Stream.concat(
							Stream.succeed(step('Working')),
							Stream.suspend(() => from(next))
						);
					const name = `${pathOf(lens).slice(1)}-${toInput(Date.now()).slice(0, 10)}.csv`;
					yield* save(name, writer.file());
					return Stream.succeed(step('Saved'));
				})
			);
		return from(null);
	});
	return Stream.unwrap(pages).pipe(
		Stream.catchCause((cause) => {
			const failure = cause.reasons.find((reason) => reason._tag === 'Fail');
			return Stream.succeed({ done, stands: failure?.error ?? stopped('unmade') });
		})
	);
};
