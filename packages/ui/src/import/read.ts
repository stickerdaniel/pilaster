const MARKS = [
	['utf-8', [0xef, 0xbb, 0xbf]],
	['utf-16le', [0xff, 0xfe]],
	['utf-16be', [0xfe, 0xff]]
] as const;

export const textIn = (bytes: Uint8Array) => {
	const [marked] = MARKS.find(([, mark]) => mark.every((byte, at) => bytes[at] === byte)) ?? [];
	if (marked) return { text: new TextDecoder(marked).decode(bytes), encoding: marked };
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		return { text, encoding: 'utf-8' as const };
	} catch {
		const text = new TextDecoder('windows-1252').decode(bytes);
		return { text, encoding: 'windows-1252' as const };
	}
};

export interface Line {
	readonly line: number;
	readonly cells: readonly string[];
}

interface Lines {
	readonly lines: readonly Line[];
	readonly open: number | undefined;
}

const breaksIn = (text: string) => text.match(/\r\n|\r|\n/g)?.length ?? 0;

const quotedAt = (text: string, start: number) => {
	let cell = '';
	let from = start + 1;
	for (;;) {
		const quote = text.indexOf('"', from);
		if (quote < 0) return undefined;
		cell += text.slice(from, quote);
		if (text[quote + 1] !== '"') return { cell, end: quote + 1 };
		cell += '"';
		from = quote + 2;
	}
};

export function* eachLine(
	text: string,
	sign: string
): Generator<Line & { readonly end: number }, number | undefined> {
	const endOf = (from: number) => {
		let at = from;
		while (at < text.length && text[at] !== sign && text[at] !== '\n' && text[at] !== '\r') at += 1;
		return at;
	};
	let [at, line] = [0, 1];
	while (at < text.length) {
		const first = line;
		const cells: string[] = [];
		let isHeld = false;
		for (;;) {
			const quoted = text[at] === '"' ? quotedAt(text, at) : { cell: '', end: at };
			if (!quoted) return line;
			const end = endOf(quoted.end);
			const cell = quoted.cell + text.slice(quoted.end, end);
			isHeld ||= end > at;
			line += breaksIn(quoted.cell);
			cells.push(cell);
			at = end;
			if (at >= text.length || text[at] !== sign) break;
			at += 1;
		}
		if (isHeld) yield { line: first, cells, end: at };
		at += text.startsWith('\r\n', at) ? 2 : 1;
		line += 1;
	}
	return undefined;
}

export const linesIn = (text: string, sign: string, most = Infinity): Lines => {
	const lines: Line[] = [];
	const read = eachLine(text, sign);
	while (lines.length < most) {
		const { value, done } = read.next();
		if (done) return { lines, open: value };
		lines.push({ line: value.line, cells: value.cells });
	}
	return { lines, open: undefined };
};

const SIGNS = [',', ';', '\t', '|'];
const ONE_COLUMN = '';
const SAMPLE = 20;

export const signsIn = (text: string): readonly string[] => {
	const fits = SIGNS.map((sign) => {
		const widths = linesIn(text, sign, SAMPLE).lines.map(({ cells }) => cells.length);
		const [width = 1] = widths;
		return { sign, count: width === 1 ? 0 : widths.filter((each) => each === width).length };
	});
	const most = Math.max(...fits.map(({ count }) => count));
	return most === 0
		? [ONE_COLUMN]
		: fits.flatMap(({ sign, count }) => (count === most ? [sign] : []));
};
