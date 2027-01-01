import { inLanguage, withMark, type Field, type Language } from '#repo/core/internal';

export interface Target {
	readonly field: Field;
	readonly title: string;
	readonly names: readonly string[];
	readonly others: readonly Language[];
}

export const targetsOf = (fields: readonly Field[]): readonly Target[] =>
	fields.flatMap((field) => {
		const { id, title, texts, headings } = field;
		const [first, ...others] = texts;
		if (!first) return [{ field, title, names: [title, id, ...headings], others: [] }];
		if (!first.language)
			return texts.map((line) => {
				const name = `${title}, ${line.title}`;
				return { field: line, title: name, names: [name, line.id, ...line.headings], others: [] };
			});
		return [
			{
				field: first,
				title: inLanguage(title, first.language),
				names: [title, id, ...headings],
				others: others.flatMap(({ language }) => language ?? [])
			},
			...texts.map((text) => ({
				field: text,
				title: inLanguage(title, text.language),
				names: [
					inLanguage(title, text.language),
					withMark(title, `(${text.language?.name})`),
					text.id
				],
				others: []
			}))
		];
	});

export const lettersOf = (name: string) =>
	name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^\p{L}\p{N}]/gu, '');

export const isNamedIn = (head: string, targets: readonly Target[]) => {
	const plain = lettersOf(head);
	const names = targets.flatMap(({ names }) => names);
	return names.some((name) => name === head.trim() || (plain !== '' && lettersOf(name) === plain));
};

export const matched = (
	heads: readonly string[],
	targets: readonly Target[]
): ReadonlyArray<Target | undefined> => {
	const taken = new Set<string>();
	const onlyOne = (isNamed: (name: string) => boolean) => {
		const found = targets.filter(({ names }) => names.some(isNamed));
		return found.length === 1 ? found[0] : undefined;
	};
	return heads.map((head) => {
		const [exact, plain] = [head.trim(), lettersOf(head)];
		const target =
			onlyOne((name) => name === exact) ??
			(plain === '' ? undefined : onlyOne((name) => lettersOf(name) === plain));
		if (!target || taken.has(target.field.id)) return undefined;
		taken.add(target.field.id);
		return target;
	});
};

export type Way = 'point' | 'comma' | 'dayFirst' | 'monthFirst' | 'apart' | 'whole';

export interface Ways {
	readonly either: readonly [Way, Way];
	readonly plain: (cell: string, way: Way) => string | undefined;
	readonly leaning?: (cell: string) => Way | undefined;
}

interface Decision {
	readonly way?: Way | undefined;
	readonly open?: string;
}

export const readingsOf = (cell: string, { either, plain }: Ways) =>
	either.flatMap((way) => {
		const text = plain(cell, way);
		return text === undefined ? [] : [{ way, text }];
	});

export const decided = (
	cells: readonly string[],
	readingsFor: (cell: string) => ReturnType<typeof readingsOf>,
	leaning?: Ways['leaning']
): Decision => {
	const found = new Set<Way>();
	let open: string | undefined;
	for (const cell of cells) {
		const [one, other] = readingsFor(cell);
		if (!one || one.text === other?.text) continue;
		if (other) open ??= cell;
		const way = other ? leaning?.(cell) : one.way;
		if (way) found.add(way);
	}
	const [way, ...against] = found;
	return open === undefined || (way && against.length === 0) ? { way } : { open };
};

const isGrouped = (whole: string) => /^[1-9]\d{0,2}([.,' ])\d{3}(\1\d{3})*$/.test(whole);

export const digitsIn = (digits: string, way: Way) => {
	const [whole = '', part, ...more] = digits.split(way === 'comma' ? ',' : '.');
	const isWhole = /^\d+$/.test(whole) || isGrouped(whole) || (whole === '' && part !== undefined);
	if (!isWhole || more.length > 0 || (part !== undefined && !/^\d+$/.test(part))) return undefined;
	const plain = whole.replace(/\D/g, '') || '0';
	return part === undefined ? plain : `${plain}.${part}`;
};

const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[\sT,]+(.+))?$/;
const YEAR_LAST = /^(\d{1,2})([-/.])\s?(\d{1,2})\2\s?(\d{4}|\d{2})(?:[\sT,]+(.+))?$/;
const LAST_SHORT_YEAR = 29;

const partsIn = (cell: string, way: Way) => {
	const [, year = '', , month = '', day = '', rest] = YEAR_FIRST.exec(cell) ?? [];
	if (year) return { year, month, day, rest };
	const [, first = '', , second = '', last = '', clock] = YEAR_LAST.exec(cell) ?? [];
	return way === 'dayFirst'
		? { year: last, month: second, day: first, rest: clock }
		: { year: last, month: first, day: second, rest: clock };
};

export const hasOpenYear = (cell: string) => {
	const [, , , , year = ''] = YEAR_LAST.exec(cell.trim()) ?? [];
	return year.length === 2 && Number(year) > LAST_SHORT_YEAR;
};

export const dayIn = (cell: string, way: Way) => {
	const text = cell.trim();
	const { year, month, day, rest } = partsIn(text, way);
	if (year === '' || hasOpenYear(text)) return undefined;
	const written = [year.padStart(4, '20'), month.padStart(2, '0'), day.padStart(2, '0')].join('-');
	const at = new Date(`${written}T00:00:00Z`);
	const isDay = !Number.isNaN(at.getTime()) && at.toISOString().startsWith(written);
	return isDay ? { day: written, rest } : undefined;
};

export const dayLeaning = (cell: string): Way | undefined =>
	/^\d{1,2}\./.test(cell.trim()) ? 'dayFirst' : undefined;
