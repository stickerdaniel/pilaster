import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import {
	ARCHIVED_AT,
	cell,
	orderOf,
	showsArchived,
	type AnyResource,
	type ExportAsked,
	type ExportRow,
	type SortPlace
} from '#repo/core/internal';
import { toInput, type AnyBoundField } from '#repo/fields/internal';
import { ExportPages } from '../resource/panel-queries.ts';
import { ARCHIVED_BY } from './archive.ts';
import { cellsIn, titlesIn, writesComma } from './cell-text.ts';
import { MOST_EXPORTED, type Exporting, type ExportStands, type ExportStep } from './exporting.ts';
import type { Kit } from './kit.ts';
import { pathOf } from './routes.ts';

const MARK = '\uFEFF';
const END = '\r\n';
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
	columns: readonly AnyBoundField[],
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

const KEPT_FOR = '1 minute';

const save = (name: string, parts: readonly string[]) =>
	Effect.gen(function* () {
		const url = URL.createObjectURL(new Blob([...parts], { type: 'text/csv;charset=utf-8' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		yield* Effect.forkDetach(
			Effect.andThen(
				Effect.sleep(KEPT_FOR),
				Effect.sync(() => URL.revokeObjectURL(url))
			)
		);
	});

type Stopped = Extract<ExportStands, { readonly _tag: 'Stopped' }>;
const stopped = (why: Stopped['why'], field?: string): Stopped => ({ _tag: 'Stopped', why, field });

const ANSWERED_WITHIN = '30 seconds';
const Refusal = Schema.Struct({ rejection: Schema.Struct({ field: Schema.String }) });

const whyOf = (failure: { readonly _tag: string }) => {
	if (failure._tag === 'Denied') return stopped('right');
	if (failure._tag !== 'Rejected') return stopped('unanswered');
	const refusal = Option.getOrUndefined(Schema.decodeUnknownOption(Refusal)(failure));
	return refusal ? stopped('field', refusal.rejection.field) : stopped('lens');
};

const asking = Effect.map(ExportPages, ({ exported, whileSignedIn }) =>
	Effect.fnUntraced(function* ({ exports }: AnyResource, asked: ExportAsked) {
		if (!exported || !exports) return yield* Effect.fail(stopped('unanswered'));
		const page = exported(exports, asked).pipe(
			Effect.timeoutOrElse({
				duration: ANSWERED_WITHIN,
				orElse: () => Effect.fail({ _tag: 'Unknown' })
			}),
			Effect.retry({
				while: ({ _tag }) => _tag === 'Unknown' || _tag === 'TimedOut',
				times: 3,
				schedule: Schedule.exponential('1 second')
			})
		);
		return yield* Effect.mapError(whileSignedIn(page), whyOf);
	})
);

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
		.filter((id) => id in kit.resource.schema.fields);
};

export const exportedFrom = (
	kit: Kit | undefined,
	{ person, columns: shown, listing }: Exporting
): Stream.Stream<ExportStep, never, ExportPages> => {
	if (!kit) return Stream.succeed({ done: 0, stands: stopped('unmade') });
	const { resource } = kit;
	const columns = columnsIn(kit, person, shown, listing);
	const fields = columns.map(kit.field);
	const asked = { ...Struct.omit(listing, ['take']), fields: columns };
	const { lens = resource.resourceName } = listing;
	let done = 0;
	const step = (tag: 'Working' | 'Saved'): ExportStep => ({ done, stands: { _tag: tag } });
	const load = Effect.tryPromise({
		try: () => kit.load(fields.flatMap(({ id, texts }) => [id, ...texts.map(({ id }) => id)])),
		catch: () => stopped('unmade')
	});
	const pages = Effect.map(Effect.zip(asking, load), ([ask]) => {
		const writer = writerOf(fields, { descending: listing.sort.descending });
		const from = (after: string | null): Stream.Stream<ExportStep, Stopped> =>
			Stream.unwrap(
				Effect.gen(function* () {
					const { rows, next } = yield* ask(resource, { ...asked, after });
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
