import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { cell, REASON_TITLE, unguarded, type ImportLeft } from '#repo/core/internal';
import { writesComma } from '../pages/cell-text.ts';
import { END, MARK, save } from '../pages/save-file.ts';
import { FileCalls } from '../resource/panel-queries.ts';
import { correctedIn, reasonOf, summaryOf, type Book, type Parts, type Row } from './book.ts';
import { ANSWERED_WITHIN, isLost, patiently, troubleOf } from './checking.ts';
import type { Example } from './example.ts';
import { paced } from './pace.ts';
import { ownerIn } from './takes.ts';

interface Left {
	readonly cells: readonly string[];
	readonly reason: string;
}

export const writtenFile = (
	heads: readonly string[],
	rows: ReadonlyArray<readonly string[]>
): readonly string[] => {
	const separator = writesComma() ? ';' : ',';
	const lineOf = (cells: readonly string[]) =>
		`${cells.map((each) => cell(unguarded(each))).join(separator)}${END}`;
	return [`${MARK}${lineOf(heads)}`, ...rows.map(lineOf)];
};

export const leftFile = (columns: readonly string[], rows: readonly Left[]) => {
	const width = rows.reduce((most, { cells }) => Math.max(most, cells.length), columns.length);
	const padded = (cells: readonly string[]) =>
		Array.from({ length: width }, (_, at) => cells[at] ?? '');
	return writtenFile(
		[...padded(columns), REASON_TITLE],
		rows.map(({ cells, reason }) => [...padded(cells), reason])
	);
};

export const nameWith = (file: string, end: string) => `${file.replace(/\.[^.]*$/, '')}-${end}.csv`;

export const saveWrong = (book: Book) => {
	const { groups, faultsOf } = summaryOf(book);
	const rows = groups
		.flatMap(({ rows }) => rows)
		.toSorted((a, b) => a.line - b.line)
		.map((row) => ({ cells: writtenIn(book, row), reason: reasonOf(faultsOf(row)) }));
	return save(nameWith(book.opened.name, 'wrong'), leftFile(book.heads, rows));
};

const writtenIn = ({ columns }: Book, { cells, before, picked = {} }: Row) =>
	cells.map((text, at) => {
		const { target } = columns[at] ?? {};
		const named = target && picked[ownerIn(target)];
		return named && before?.[at] === text ? named.id : text;
	});

export const saveCorrected = (book: Book) =>
	save(
		nameWith(book.opened.name, 'corrected'),
		writtenFile(
			book.heads,
			correctedIn(book).map((row) => writtenIn(book, row))
		)
	);

export const saveLeft = Effect.fnUntraced(
	function* (id: string, file: string) {
		const { imports, whileSignedIn } = yield* FileCalls;
		if (!imports) return 'unanswered' as const;
		const rows: Left[] = [];
		const pageAfter = (after: number | null) => whileSignedIn(patiently(imports.left(id, after)));
		let page: ImportLeft = yield* pageAfter(null);
		rows.push(...page.rows);
		while (page.next !== null) {
			page = yield* pageAfter(page.next);
			rows.push(...page.rows);
		}
		yield* save(nameWith(file, 'wrong'), leftFile(page.columns, rows));
		return 'saved' as const;
	},
	Effect.catch((failure) => Effect.succeed(troubleOf(failure)))
);

export const saveExample = (name: string, { heads, cells }: Example) =>
	save(name, writtenFile(heads, [cells]));

const AT_ONCE = 2;
const AGAIN = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('10 seconds')]);

export const sent = (id: string, parts: Parts) =>
	Effect.gen(function* () {
		const { imports, whileSignedIn } = yield* FileCalls;
		if (!imports) return;
		const pace = paced();
		const give = Effect.fnUntraced(function* (part: number) {
			yield* pace.rest;
			const rows = parts.at(part);
			const call = Effect.suspend(() => imports.give(id, part, rows)).pipe(
				Effect.timeoutOrElse({
					duration: ANSWERED_WITHIN,
					orElse: () => Effect.fail({ _tag: 'Unknown' } as const)
				}),
				Effect.retry({ while: isLost, schedule: AGAIN })
			);
			yield* whileSignedIn(call);
		});
		yield* Effect.forEach(
			Array.from({ length: parts.count }, (_, part) => part),
			give,
			{ concurrency: AT_ONCE, discard: true }
		);
	}).pipe(Effect.ignore);
