import type { Run } from './compare.ts';
import { countsIn, headlineOf, tablesOf, type Table } from './tables.ts';

const WIDEST = 32;
const GAP = '  ';

const wrapped = (text: string) =>
	text
		.replace(/[^\P{Cc}\n]/gu, ' ')
		.split('\n')
		.flatMap((line) => {
			const lines: string[] = [];
			let rest = line;
			while (rest.length > WIDEST) {
				const space = rest.lastIndexOf(' ', WIDEST);
				const end = space > 0 ? space : WIDEST;
				lines.push(rest.slice(0, end));
				rest = rest.slice(end).trimStart();
			}
			return [...lines, rest];
		});

const printed = ({ title, about, columns, rows, count }: Table) => {
	const cells = [
		columns,
		...rows.map((row) =>
			row.map((cell) => (typeof cell === 'string' ? cell : cell.map(({ text }) => text).join('\n')))
		)
	].map((row) => row.map(wrapped));
	const widths = columns.map((_, column) =>
		Math.max(...cells.flatMap((row) => (row[column] ?? []).map(({ length }) => length)))
	);
	const lineOf = (parts: readonly string[]) =>
		parts
			.map((part, column) => part.padEnd(widths[column] ?? 0))
			.join(GAP)
			.trimEnd();
	const [head = [], ...body] = cells.map((row) =>
		Array.from({ length: Math.max(...row.map(({ length }) => length)) }, (_, line) =>
			lineOf(row.map((lines) => lines[line] ?? ''))
		)
	);
	const rule = lineOf(widths.map((width) => '-'.repeat(width)));
	return [`${title} (${count})`, about, '', ...head, rule, ...body.flat()].join('\n');
};

export const terminalReport = (run: Run) => {
	const { main, coverage } = countsIn(run);
	const widest = Math.max(...main.map(({ title }) => title.length));
	return `${[
		headlineOf(run),
		main
			.map(({ title, count }) => `${title.padEnd(widest)}  ${count}`)
			.concat(`${coverage.join('. ')}.`)
			.join('\n'),
		...tablesOf(run).map(printed)
	].join('\n\n')}\n`;
};
