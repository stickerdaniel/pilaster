import {
	countriesIn,
	labelOf,
	languageOf,
	typeFor,
	unguarded,
	type Field
} from '#repo/core/internal';
import { fieldTypes, pageLanguage, toInput, type FieldTypes } from '#repo/fields/internal';
import {
	dayIn,
	dayLeaning,
	decided,
	digitsIn,
	hasOpenYear,
	lettersOf,
	readingsOf,
	type Target,
	type Way,
	type Ways
} from './columns.ts';

export type Reading =
	| { readonly _tag: 'Value'; readonly value: unknown }
	| { readonly _tag: 'Named'; readonly name: string }
	| { readonly _tag: 'Empty' }
	| { readonly _tag: 'Unread'; readonly reason: string };

export type Column =
	| { readonly _tag: 'LeftOut'; readonly reason: string }
	| {
			readonly _tag: 'Undecided';
			readonly cell: string;
			readonly readings: ReadonlyArray<{ readonly way: Way; readonly reading: Reading }>;
	  }
	| { readonly _tag: 'Decided'; readonly read: (cell: string) => Reading };

interface Reader {
	readonly ways?: Ways;
	readonly read: (text: string) => Reading;
	readonly asks: (cell: string) => string;
}

type ReaderFor = (field: Field, cells: readonly string[], types: FieldTypes) => Reader;

const EMPTY: Reading = { _tag: 'Empty' };
const unread = (reason: string): Reading => ({ _tag: 'Unread', reason });
const valued = (value: unknown, reason: string): Reading =>
	value === undefined ? unread(reason) : { _tag: 'Value', value };

const isBlank = (cell: string) => cell.trim() === '';

const once = <A>(make: (cell: string) => A) => {
	const made = new Map<string, A>();
	return (cell: string) => {
		const known = made.get(cell);
		if (known !== undefined) return known;
		const value = make(cell);
		made.set(cell, value);
		return value;
	};
};

const folded = (text: string) =>
	text
		.normalize('NFKC')
		.toLowerCase()
		.replace(/\s*,\s*/g, ',')
		.replace(/\s+/g, ' ')
		.trim();

const asWritten: ReaderFor = () => ({
	read: (text) => ({ _tag: 'Value', value: text }),
	asks: () => 'Enter a text.'
});

const trimmed: ReaderFor = (...given) => ({
	...asWritten(...given),
	read: (text) => ({ _tag: 'Value', value: text.trim() })
});

const plainNumber = (cell: string) =>
	cell
		.normalize('NFKC')
		.replace(/\p{Cf}/gu, '')
		.replace(/[’‘´`]/g, "'")
		.replace(/−/g, '-')
		.trim()
		.replace(/^\+(?=[\d.,])/, '');

const signIn = (text: string) => text.trim().toUpperCase().replace(/\.$/, '');

const NUMBER =
	/^(-?)\s*([^\d.,-]*(?:\.\s+)?)(-?)\s*((?:\d|(?<!\p{L})[.,])(?:[\d.,' ]*\d)?)\s*(\D*)$/u;

const PLAIN = /^(-?)([\d.,]*\d)$/;

const amountIn = (cell: string) => {
	const [, minus = '', only] = PLAIN.exec(cell) ?? [];
	if (only !== undefined) return { minus, digits: only, sign: undefined };
	const text = plainNumber(cell);
	const inside = /^\((.*)\)$/.exec(text)?.[1];
	const [, before, front = '', behind, digits, back = ''] = NUMBER.exec(inside ?? text) ?? [];
	const minuses = [inside, before, behind].filter(Boolean).length;
	const signs = [front, back].map(signIn).filter(Boolean);
	return digits === undefined || minuses > 1 || signs.length > 1
		? undefined
		: { minus: minuses === 1 ? '-' : '', digits, sign: signs[0] };
};

const signsOf = (currency: string) =>
	[pageLanguage(), 'en'].flatMap((language) =>
		(['symbol', 'narrowSymbol', 'code'] as const).flatMap((currencyDisplay) =>
			new Intl.NumberFormat(language, { style: 'currency', currency, currencyDisplay })
				.formatToParts(1)
				.flatMap(({ type, value }) => (type === 'currency' ? [signIn(plainNumber(value))] : []))
		)
	);

const isCurrency = (sign: string) =>
	/^\p{Sc}$/u.test(sign) || Intl.supportedValuesOf('currency').includes(sign);

const isNameOfAll = (code: string, signs: readonly string[]) =>
	/^[A-Z]{3}$/.test(code) && signs.every((sign) => signsOf(code).includes(sign));

const IS_SHORTENED = /\de[+-]?\d+$/i;

const number: ReaderFor = (field, cells) => {
	const { currency } = field;
	const own = currency === undefined ? undefined : signsOf(currency);
	const known = new Map<string, boolean>();
	const isKnown = (sign: string) => {
		const isOne = known.get(sign) ?? own?.includes(sign) ?? isCurrency(sign);
		known.set(sign, isOne);
		return isOne;
	};
	const used = new Set(own ? [] : cells.flatMap((cell) => amountIn(cell)?.sign ?? []));
	const signs = [...used].filter(isKnown);
	const isMixed = signs.length > 1 && !signs.some((sign) => isNameOfAll(sign, signs));
	return {
		ways: {
			either: ['point', 'comma'],
			plain: (cell, way) => {
				const amount = amountIn(cell);
				const sign = amount?.sign;
				if (!amount || (sign !== undefined && (isMixed || !isKnown(sign)))) return undefined;
				const digits = digitsIn(amount.digits, way);
				return digits === undefined ? undefined : amount.minus + digits;
			}
		},
		read: (text) => {
			const value = fieldTypes.number.parse(text, field);
			return valued(
				value === undefined ? undefined : value + 0,
				'This number has too many digits.'
			);
		},
		asks: (cell) => {
			if (IS_SHORTENED.test(cell.trim()))
				return 'The spreadsheet shortened this number. Show all its digits there and save the file again.';
			if (cell.trim().endsWith('%'))
				return 'A percentage can mean two numbers, such as 12 or 0.12. Enter the number alone.';
			if (isMixed && amountIn(cell)?.sign)
				return `This column has amounts in ${signs.join(' and ')}. Enter the numbers alone.`;
			return currency === undefined
				? 'Enter a number, such as 1234.5.'
				: `Enter an amount in ${currency}, such as 1234.5.`;
		}
	};
};

const LONG_CLOCK = /^(-?)(\d+):([0-5]\d):([0-5]\d)$/;

const duration: ReaderFor = (field) => {
	const isShort = field.unit === 'seconds';
	const isOpen = (cell: string) => isShort && /^-?\d+:\d\d$/.test(cell);
	return {
		ways: {
			either: ['point', 'comma'],
			plain: (cell, way) => {
				const text = plainNumber(cell);
				if (isOpen(text)) return undefined;
				const [, minus, hours, minutes, seconds] = LONG_CLOCK.exec(text) ?? [];
				if (hours) return `${minus}${hours} h ${minutes} min ${seconds} s`;
				const parts = text.split(/(\d(?:[\d.,']*\d)?)/).map((part) => {
					return /^\d/.test(part) ? digitsIn(part, way) : part;
				});
				return parts.includes(undefined) ? undefined : parts.join('');
			}
		},
		read: (text) =>
			valued(
				fieldTypes.duration.parse(text, field),
				`Enter a length in whole ${field.unit ?? 'minutes'}, such as 90 or 1 h 30 min.`
			),
		asks: (cell) =>
			isOpen(plainNumber(cell))
				? 'This can mean hours or minutes. Enter a length such as 1 h 30 min.'
				: 'Enter a length of time, such as 90 or 1 h 30 min.'
	};
};

const YES = ['yes', 'true', '1', 'x', 'ja', 'wahr'];
const NO = ['no', 'false', '0', 'nein', 'falsch'];

const boolean: ReaderFor = (field, _, types) => {
	const type = typeFor(types, field);
	const wordOf = (value: boolean) =>
		type.text({
			field,
			value,
			label: '',
			now: undefined,
			record: '',
			linked: false,
			target: undefined,
			languages: []
		});
	const words = new Map([
		...YES.map((word) => [word, true] as const),
		...NO.map((word) => [word, false] as const),
		...[true, false].map((value) => [folded(wordOf(value)), value] as const)
	]);
	const asked = `Enter ${wordOf(true)} or ${wordOf(false)}.`;
	return { read: (text) => valued(words.get(folded(text)), asked), asks: () => asked };
};

const optionsOf = (field: Field) => {
	const options = field.choices.map((value) => ({ value, label: labelOf(field, value) }));
	const named = Map.groupBy(
		options.flatMap(({ value, label }) =>
			[...new Set([folded(value), folded(label)])].map((name) => ({ name, value }))
		),
		({ name }) => name
	);
	return (text: string): readonly string[] => {
		const exact = options.find(({ label }) => label === text.trim());
		return exact ? [exact.value] : (named.get(folded(text)) ?? []).map(({ value }) => value);
	};
};

const SHOWN = 8;

const choiceAsked = (field: Field, count: string) =>
	field.choices.length > SHOWN
		? `Enter ${count} of the values that the form offers.`
		: `Enter ${count} of these: ${field.choices.map((value) => labelOf(field, value)).join(', ')}.`;

const TWO_CHOICES = 'This can mean two choices. Enter the exact words of the form.';

const choice: ReaderFor = (field) => {
	const valuesFor = optionsOf(field);
	return {
		read: (text) => {
			const [value, ...others] = valuesFor(text);
			return others.length > 0 ? unread(TWO_CHOICES) : valued(value, choiceAsked(field, 'one'));
		},
		asks: () => choiceAsked(field, 'one')
	};
};

const choices: ReaderFor = (field) => {
	const valuesFor = optionsOf(field);
	const inOrder = (values: ReadonlySet<string>) =>
		field.choices.filter((value) => values.has(value));
	const listsIn = (text: string) => {
		const pieces = text.split(',');
		const lists = new Map<string, readonly string[]>();
		const walk = (from: number, values: ReadonlySet<string>) => {
			if (lists.size > 1) return;
			if (from === pieces.length) {
				const list = inOrder(values);
				lists.set(JSON.stringify(list), list);
				return;
			}
			if (pieces[from]?.trim() === '') walk(from + 1, values);
			for (let to = from + 1; to <= pieces.length; to += 1)
				for (const value of valuesFor(pieces.slice(from, to).join(',')))
					walk(to, new Set([...values, value]));
		};
		walk(0, new Set());
		return [...lists.values()];
	};
	return {
		read: (text) => {
			const [list, ...others] = listsIn(text);
			return others.length > 0 ? unread(TWO_CHOICES) : valued(list, choiceAsked(field, 'some'));
		},
		asks: () => choiceAsked(field, 'some')
	};
};

const tags: ReaderFor = () => ({
	ways: {
		either: ['apart', 'whole'],
		plain: (cell, way) => {
			const words = (way === 'apart' ? cell.split(',') : [cell]).map((word) => word.trim());
			return JSON.stringify(words.filter(Boolean));
		}
	},
	read: (text) => ({ _tag: 'Value', value: JSON.parse(text) }),
	asks: () => 'Enter tags with a comma between them.'
});

const CLOCK = /^(\d{1,2}):(\d\d)(?::(\d\d)(?:[.,](\d{1,3})\d*)?)?(?:\s*([ap])\.?\s?m\.?)?$/i;

const clockIn = (text: string) => {
	const [, hour, minute, second = '00', part = '', half] = CLOCK.exec(text.trim()) ?? [];
	if (hour === undefined) return undefined;
	const given = Number(hour);
	if (half && (given < 1 || given > 12)) return undefined;
	const hours = half ? (given % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : given;
	return hours > 23 || Number(minute) > 59 || Number(second) > 59
		? undefined
		: `${String(hours).padStart(2, '0')}:${minute}:${second}.${part.padEnd(3, '0')}`;
};

const MIDNIGHT = '00:00:00.000';
const FOUR_DIGITS = 'This year can mean two centuries. Enter it with four digits.';

const date: ReaderFor = () => ({
	ways: {
		either: ['dayFirst', 'monthFirst'],
		leaning: dayLeaning,
		plain: (cell, way) => {
			const { day, rest } = dayIn(cell, way) ?? {};
			return rest === undefined || clockIn(rest) === MIDNIGHT ? day : undefined;
		}
	},
	read: (text) => ({ _tag: 'Value', value: text }),
	asks: (cell) => (hasOpenYear(cell) ? FOUR_DIGITS : 'Enter a day, such as 2027-01-31.')
});

const ZONE = /\s*(Z|[+-]\d\d:?\d\d)$/i;
const HOUR = 3_600_000;

const instantIn = (text: string): Reading => {
	const at = new Date(text).getTime();
	if (ZONE.test(text)) return valued(Number.isNaN(at) ? undefined : at, 'Enter a valid zone.');
	const shown = toInput(at);
	if (!text.startsWith(shown))
		return unread('The clocks skip this time on that day. Enter another time.');
	return [at - HOUR, at + HOUR].some((other) => toInput(other) === shown)
		? unread(
				'The clocks show this time twice on that day. Add the zone, such as 2027-10-31 02:30+01:00.'
			)
		: { _tag: 'Value', value: at };
};

const dateTime: ReaderFor = () => ({
	ways: {
		either: ['dayFirst', 'monthFirst'],
		leaning: dayLeaning,
		plain: (cell, way) => {
			const { day, rest = '00:00' } = dayIn(cell, way) ?? {};
			const clock = clockIn(rest.replace(ZONE, ''));
			const zone = ZONE.exec(rest)?.[1]?.toUpperCase() ?? '';
			return day && clock && `${day}T${clock}${zone.replace(/(\d\d):?(\d\d)$/, '$1:$2')}`;
		}
	},
	read: instantIn,
	asks: (cell) =>
		hasOpenYear(cell) ? FOUR_DIGITS : 'Enter a day and a time, such as 2027-01-31 14:30.'
});

const time: ReaderFor = () => {
	const asked = 'Enter a time of day in hours and minutes, such as 14:30.';
	return {
		read: (text) => {
			const clock = clockIn(text);
			return valued(clock?.endsWith(':00.000') ? clock.slice(0, 5) : undefined, asked);
		},
		asks: () => asked
	};
};

const country: ReaderFor = () => {
	const languages = new Set([pageLanguage(), 'en', ...(globalThis.navigator?.languages ?? [])]);
	const codes = new Map<string, Set<string>>();
	for (const language of languages)
		for (const { code, name } of countriesIn(language))
			for (const each of [code, name].map(lettersOf))
				codes.set(each, (codes.get(each) ?? new Set()).add(code));
	const asked = 'Enter a country by its name or its two letters, such as DE.';
	return {
		read: (text) => {
			const [code, ...others] = codes.get(lettersOf(text)) ?? [];
			return valued(others.length > 0 ? undefined : code, asked);
		},
		asks: () => asked
	};
};

const relation: ReaderFor = () => ({
	read: (text) => ({ _tag: 'Named', name: text.trim() }),
	asks: () => 'Enter the name of a record or its ID.'
});

const READERS: { readonly [kind in string]?: ReaderFor } = {
	text: asWritten,
	longText: asWritten,
	code: asWritten,
	url: trimmed,
	email: trimmed,
	slug: trimmed,
	number,
	money: number,
	duration,
	boolean,
	choice,
	choices,
	tags,
	date,
	dateTime,
	time,
	country,
	relation
};

const LOSES_FORMAT = 'is a formatted text, and an export writes its words alone';
const WHY_NOT: { readonly [kind in string]?: string } = {
	address: 'has several lines, and an export writes them as one text',
	entries: 'is a list of keys and values, and one cell cannot hold them',
	file: 'is a file, and an export writes its name alone',
	markdown: LOSES_FORMAT,
	markup: LOSES_FORMAT,
	parts: 'is a list of parts, and one cell cannot hold them',
	relations: 'refers to several records, and a comma can stand in the name of one'
};

const readerFor = (types: FieldTypes, field: Field, cells: readonly string[]) => {
	const { read } = typeFor(types, field);
	if (read) {
		const asked = `Enter a valid ${field.title.toLowerCase()}.`;
		return { read: (text: string) => valued(read(text, field), asked), asks: () => asked };
	}
	return READERS[field.kind]?.(field, cells, types);
};

export const columnIn = (
	types: FieldTypes,
	{ field, others }: Target,
	written: readonly string[],
	chosen?: Way
): Column => {
	const cells = written.map(unguarded).filter((cell) => !isBlank(cell));
	const reader: Reader | undefined = readerFor(types, field, cells);
	if (!reader) {
		const why = WHY_NOT[field.kind] ?? `has the kind ${field.kind}, which no cell can be read as`;
		return { _tag: 'LeftOut', reason: `${field.title} ${why}. The import leaves it out.` };
	}
	const { ways, read, asks } = reader;
	const { language } = field;
	const readingsFor = once((cell) => (ways ? readingsOf(cell, ways) : []));
	const { way, open } =
		ways && !chosen ? decided(cells, readingsFor, ways.leaning) : { way: chosen };
	if (open !== undefined)
		return {
			_tag: 'Undecided',
			cell: open,
			readings: readingsFor(open).map(({ way, text }) => ({ way, reading: read(text) }))
		};
	const plainIn = (cell: string) => {
		if (!ways) return cell;
		const readings = readingsFor(cell);
		const [first, ...others] = readings;
		const only = others.some(({ text }) => text !== first?.text) ? undefined : first;
		return (readings.find(({ way: each }) => each === way) ?? only)?.text;
	};
	return {
		_tag: 'Decided',
		read: once((guarded) => {
			const cell = unguarded(guarded);
			if (isBlank(cell)) return EMPTY;
			const marked = language && languageOf([language, ...others], cell);
			if (language && marked && marked !== language)
				return unread(
					`This can be a text in ${marked.name}. Give it a column with the title ${field.title} in ${marked.name}.`
				);
			const text = plainIn(cell);
			return text === undefined ? unread(asks(cell)) : read(text);
		})
	};
};
