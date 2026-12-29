import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { paced } from './pace.ts';
import { eachLine, signsIn, textIn, type Line } from './read.ts';

export const MOST_BYTES = 20_000_000;
export const MOST_ROWS = 50_000;
export const MOST_COLUMNS = 100;

class FileUnfit extends Schema.TaggedError<FileUnfit>()('FileUnfit', {
	reason: Schema.String
}) {}

const refused = (reason: string) => Effect.fail(new FileUnfit({ reason }));

const SPREADSHEET = 'It is a spreadsheet file. Save it as CSV in your spreadsheet and choose that.';
const SPREADSHEETS = [
	[0x50, 0x4b, 0x03, 0x04],
	[0xd0, 0xcf, 0x11, 0xe0]
];
const NEEDS_HTTPS =
	'Files are read over https alone. Open this page with https:// and choose the file again.';
const ENDINGS = /\.(xlsx?|xlsm|xlsb|ods|numbers)$/i;

export const whyRefused = ({ name }: Pick<File, 'name'>, reason: string) =>
	ENDINGS.test(name) ? SPREADSHEET : reason;

const HEX_LENGTH = 24;

const keyOf = async (resource: string, bytes: Uint8Array) => {
	const name = new TextEncoder().encode(`${resource}\0`);
	const whole = new Uint8Array(name.length + bytes.length);
	whole.set(name);
	whole.set(bytes, name.length);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', whole));
	const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	return hex.slice(0, HEX_LENGTH);
};

export interface Opened {
	readonly name: string;
	readonly size: number;
	readonly key: string;
	readonly text: string;
	readonly signs: readonly string[];
}

export const opened = Effect.fnUntraced(function* (file: File, resource: string) {
	const bytes = yield* Effect.tryPromise({
		try: async () => new Uint8Array(await file.arrayBuffer()),
		catch: () => new FileUnfit({ reason: 'The browser could not read it. Choose it again.' })
	});
	if (SPREADSHEETS.some((mark) => mark.every((byte, at) => bytes[at] === byte)))
		return yield* refused(SPREADSHEET);
	if (globalThis.crypto?.subtle === undefined) return yield* refused(NEEDS_HTTPS);
	const key = yield* Effect.promise(() => keyOf(resource, bytes));
	const { text } = textIn(bytes);
	if (text.trim() === '') return yield* refused('It is empty.');
	return { name: file.name, size: file.size, key, text, signs: signsIn(text) } satisfies Opened;
});

export const linesOf = Effect.fnUntraced(function* ({ text }: Opened, sign: string) {
	const pace = paced();
	const lines: Line[] = [];
	const read = eachLine(text, sign);
	for (;;) {
		const { value, done } = read.next();
		if (done && value !== undefined)
			return yield* refused(
				`A quote opens in line ${value.toLocaleString('en')} and never closes. Close it and save the file again.`
			);
		if (done) break;
		lines.push({ line: value.line, cells: value.cells });
		if (lines.length > MOST_ROWS + 1)
			return yield* refused(
				`It has more than ${MOST_ROWS.toLocaleString('en')} rows. Divide it into several files.`
			);
		if (pace.isDue()) yield* pace.rest;
	}
	const [head, ...rows] = lines;
	if (!head || rows.length === 0) return yield* refused('It has headings and no rows.');
	if (head.cells.length > MOST_COLUMNS)
		return yield* refused(
			`It has ${head.cells.length.toLocaleString('en')} columns, and an import takes ${MOST_COLUMNS}. Take out those that you do not need.`
		);
	return { heads: head.cells, rows };
});
