import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import * as Struct from 'effect/Struct';
import { cell, orderOf, type ExportRow, type SortPlace } from '#repo/core/internal';
import { toInput, type AnyBoundField } from '#repo/fields/internal';
import { ExportPages } from '../resource/panel-queries.ts';
import { cellsIn, titlesIn, writesComma } from './cell-text.ts';
import { ExportStands, MOST_EXPORTED, UNMADE, type Exporting } from './exporting.ts';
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

interface Step {
	readonly done: number;
	readonly stands: ExportStands;
}

const TOO_MANY = ExportStands.cases.Stopped.make({ why: 'most', field: null });

export const exportedFrom = (
	kit: Kit | undefined,
	{ resource, columns, listing }: Exporting
): Stream.Stream<Step, never, ExportPages> => {
	if (!kit) return Stream.succeed({ done: 0, stands: UNMADE });
	const fields = columns.map(kit.field);
	const asked = { ...Struct.omit(listing, ['take']), fields: columns };
	const { lens = kit.resource.resourceName } = listing;
	let done = 0;
	const load = Effect.tryPromise({
		try: () => kit.load(fields.flatMap(({ id, texts }) => [id, ...texts.map(({ id }) => id)])),
		catch: () => UNMADE
	});
	const pages = Effect.map(Effect.zip(ExportPages, load), ([{ ask }]) => {
		const writer = writerOf(fields, { descending: listing.sort.descending });
		return Stream.paginate(
			null as string | null,
			Effect.fn(function* (after) {
				const { rows, next } = yield* ask(resource, { ...asked, after });
				done = yield* Effect.try({ try: () => writer.add(rows), catch: () => UNMADE });
				if (done > MOST_EXPORTED) return yield* Effect.fail(TOO_MANY);
				const working: Step = { done, stands: ExportStands.cases.Working.make({}) };
				if (next !== null) return [[working], Option.some(next)] as const;
				const name = `${pathOf(lens).slice(1)}-${toInput(Date.now()).slice(0, 10)}.csv`;
				yield* save(name, writer.file());
				return [[{ done, stands: ExportStands.cases.Saved.make({}) }], Option.none()] as const;
			})
		);
	});
	return Stream.unwrap(pages).pipe(
		Stream.catchCause((cause) => {
			const failure = cause.reasons.find((reason) => reason._tag === 'Fail');
			return Stream.succeed({ done, stands: failure?.error ?? UNMADE });
		})
	);
};
