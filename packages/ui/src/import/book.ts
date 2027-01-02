import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import {
	copiedFrom,
	leadingTo,
	printOf,
	unusedIn,
	useIn,
	type ImportAsked,
	type ImportChecked,
	type ImportRow,
	type Sole
} from '#repo/core/internal';
import { MOST_COLUMNS, type Opened } from './opened.ts';
import type { Line } from './read.ts';
import { isNamedIn, type Target, type Way } from './columns.ts';
import { paced } from './pace.ts';
import {
	ID,
	isIn,
	matchedIn,
	ownerIn,
	standsOf,
	type FileColumn,
	type Stands,
	type Takes
} from './takes.ts';
import { isUntouched } from './untouched.ts';

type Values = ImportChecked['values'];

export interface Fault {
	readonly column: number | undefined;
	readonly field: string | undefined;
	readonly text: string;
	readonly whole: string;
	readonly among?: string;
}

interface Checked extends Pick<
	ImportChecked,
	'id' | 'revision' | 'met' | 'how' | 'followed' | 'unique'
> {
	readonly values: Values;
	readonly record: ImportChecked['record'];
	readonly labels: ImportChecked['labels'];
	readonly key: Values[string] | undefined;
	readonly faults: readonly Fault[];
	readonly heldBack: readonly string[];
}

export interface Named {
	readonly id: string;
	readonly label: string;
}

export interface Row extends Line {
	cells: readonly string[];
	before?: readonly string[] | undefined;
	picked?: Readonly<Record<string, Named>> | undefined;
	held?: string | undefined;
	asNew?: boolean;
	without?: ReadonlySet<string> | undefined;
	dropped?: ReadonlySet<string> | undefined;
	last?: Checked | undefined;
	checked?: Checked | undefined;
}

export type Treatment = 'leaveOut' | 'change' | 'asNew';

export interface Start {
	readonly id: string;
	readonly existing: 'leaveOut' | 'change';
	readonly parts: Parts;
}

export interface Book {
	readonly opened: Omit<Opened, 'text'>;
	readonly takes: Takes;
	readonly run: string;
	readonly heads: readonly string[];
	readonly rows: readonly Row[];
	readonly open: Set<Row>;
	readonly asks: ReadonlySet<number>;
	readonly secret: ReadonlySet<number>;
	columns: readonly FileColumn[];
	way: Treatment;
	unticked: ReadonlySet<string>;
	readonly held: Set<Row>;
	groups: ReadonlyMap<string, Omit<Group, 'rows'>>;
	choices: readonly ChoiceForAll[];
	corrected?: readonly Row[] | undefined;
	summary?: Summary | undefined;
	already?: Already | undefined;
	start?: Start | undefined;
}

export interface ChoiceForAll {
	readonly key: string;
	readonly column: number;
	readonly field: string;
	readonly from: string;
	readonly to: string;
	readonly rows: readonly Row[];
}

const newRun = () => `import-${SecureRandom.uuidV4Unsafe()}`;

export const bookOf = Effect.fnUntraced(function* (
	opened: Opened,
	takes: Takes,
	{ heads, rows }: { readonly heads: readonly string[]; readonly rows: readonly Line[] }
) {
	const own: readonly Row[] = rows;
	const pace = paced();
	const columns: FileColumn[] = [];
	for (const [at, target] of matchedIn(heads, takes).entries()) {
		yield* pace.rest;
		const column = { at, head: heads[at] ?? '', target, way: undefined };
		columns.push(standing(takes, column, own));
	}
	const secret = columns.flatMap(({ at, head }) => (isNamedIn(head, takes.secrets) ? [at] : []));
	const asks = columns.flatMap(({ at, stands: { _tag } }) =>
		_tag === 'Unknown' || _tag === 'Undecided' ? [at] : []
	);
	return Equal.byReferenceUnsafe<Book>({
		opened: Struct.omit(opened, ['text']),
		takes,
		run: newRun(),
		heads,
		rows: own,
		open: new Set(own),
		asks: new Set(asks),
		secret: new Set(secret),
		columns,
		way: 'leaveOut',
		unticked: new Set(),
		held: new Set(),
		groups: new Map(),
		choices: []
	});
});

const standing = (
	takes: Takes,
	column: Omit<FileColumn, 'stands'>,
	rows: readonly Row[]
): FileColumn => {
	const stands = standsOf(takes, column, () => rows.map(({ cells }) => cells[column.at] ?? ''));
	return { ...column, stands, ...(stands._tag === 'Undecided' && { asked: stands }) };
};

const touch = (book: Book) => {
	book.corrected = undefined;
	book.summary = undefined;
	book.start = undefined;
};

export const letGo = (book: Book) => {
	for (const row of book.held) row.held = undefined;
	book.held.clear();
	book.groups = new Map();
};

const reopen = (book: Book, rows: Iterable<Row>) => {
	for (const row of rows) {
		row.checked = undefined;
		row.without = row.dropped;
		book.open.add(row);
	}
	touch(book);
};

const changeColumns = (book: Book, change: (column: FileColumn) => FileColumn) => {
	const before = book.columns;
	book.columns = before.map(change);
	const moved = new Set(
		before.flatMap(({ target }, at) =>
			target && book.columns[at]?.target !== target ? [ownerIn(target)] : []
		)
	);
	for (const row of book.rows) {
		if (row.picked) row.picked = Struct.omit(row.picked, [...moved]);
		row.dropped = undefined;
	}
	book.unticked = NOTHING;
	book.choices = [];
	book.already = undefined;
	letGo(book);
	reopen(book, book.rows);
};

const UNKNOWN: Stands = { _tag: 'Unknown' };
const LEFT: Stands = { _tag: 'Left' };

export const matchWith = (book: Book, at: number, target: Target | undefined) =>
	changeColumns(book, (column) => {
		if (column.at !== at)
			return target && column.target && column.target.field.id === target.field.id
				? { at: column.at, head: column.head, target: undefined, way: undefined, stands: UNKNOWN }
				: column;
		const { head } = column;
		return target
			? standing(book.takes, { at, head, target, way: undefined }, book.rows)
			: { at, head, target, way: undefined, stands: LEFT };
	});

export const readWith = (book: Book, at: number, way: Way) =>
	changeColumns(book, (column) =>
		column.at === at ? standing(book.takes, { ...column, way }, book.rows) : column
	);

export const leaveUnknown = (book: Book) =>
	changeColumns(book, (column) =>
		column.stands._tag === 'Unknown' ? { ...column, stands: LEFT } : column
	);

export interface Entered {
	readonly column: number;
	readonly field: string;
	readonly text: string;
	readonly named?: Named | undefined;
}

const isCorrected = ({ cells, before = cells, picked = {} }: Row) =>
	!isEmpty(picked) || cells.some((cell, at) => cell !== (before[at] ?? ''));

export const correctedIn = (book: Book) =>
	(book.corrected ??= book.rows.filter(({ before }) => before !== undefined));

const enter = (row: Row, { column, field, text, named }: Entered) => {
	row.before ??= row.cells;
	const width = Math.max(row.cells.length, column + 1);
	row.cells = Array.from({ length: width }, (_, at) =>
		at === column ? text : (row.cells[at] ?? '')
	);
	row.picked = { ...Struct.omit(row.picked ?? {}, [field]), ...(named && { [field]: named }) };
	if (isCorrected(row)) return;
	row.cells = row.before;
	row.before = undefined;
	row.picked = undefined;
};

export const correct = (book: Book, group: Group, row: Row, entered: Entered) => {
	enter(row, entered);
	row.held = group.key;
	book.held.add(row);
	book.groups = new Map([...book.groups, [group.key, Struct.omit(group, ['rows'])]]);
	reopen(book, [row]);
};

export const chooseForAll = (
	book: Book,
	{ key, rows, from }: Pick<ChoiceForAll, 'key' | 'rows' | 'from'>,
	entered: Entered
) => {
	for (const row of rows) enter(row, entered);
	const { column, field, text: to } = entered;
	const isKnown = book.choices.some((each) => each.key === key);
	const choice = {
		key: isKnown ? key : `${key}|${book.choices.length}`,
		column,
		field,
		from,
		to,
		rows
	};
	book.choices = isKnown
		? book.choices.map((each) => (each.key === key ? choice : each))
		: [...book.choices, choice];
	reopen(book, rows);
};

export const treat = (book: Book, way: Treatment) => {
	const isAsNew = way === 'asNew';
	const turned = book.rows.filter(
		(row) => (row.asNew ?? false) !== isAsNew && (row.asNew || row.checked?.how === 'file')
	);
	for (const row of turned) row.asNew = isAsNew;
	book.way = way;
	letGo(book);
	reopen(book, turned);
};

const faultyIn = ({ takes }: Book, { checked }: Row, field: string) => {
	if (!checked || checked.revision === null) return false;
	const among = changedIn(checked).filter((each) => each === field);
	return checked.faults.some(
		({ field: at }) =>
			at === field || (at !== undefined && leadingTo(takes.schema, at, among).length > 0)
	);
};

export const tick = (book: Book, field: string, isTicked: boolean) => {
	const unticked = new Set(book.unticked);
	if (isTicked) unticked.delete(field);
	else unticked.add(field);
	book.unticked = unticked;
	const turned = book.rows.filter((row) =>
		isTicked ? row.dropped?.has(field) : faultyIn(book, row, field)
	);
	for (const row of turned) {
		const dropped = new Set(row.dropped);
		if (isTicked) dropped.delete(field);
		else dropped.add(field);
		row.dropped = dropped.size > 0 ? dropped : undefined;
		row.last = row.checked ?? row.last;
	}
	letGo(book);
	reopen(book, turned);
};

interface Read {
	readonly id: string | null;
	readonly values: Record<string, Values[string]>;
	readonly names: Record<string, string>;
	readonly unread: readonly string[];
	readonly faults: readonly Fault[];
}

const NOTHING: ReadonlySet<string> = new Set();

const tooWide = ({ heads }: Book, { cells }: Row): Fault | undefined => {
	const last = cells.findLastIndex((cell) => cell.trim() !== '');
	if (last < heads.length) return undefined;
	const [has, of] = [last + 1, heads.length].map((count) => count.toLocaleString('en'));
	const text = `It has ${has} cells, and the file has ${of} ${of === '1' ? 'column' : 'columns'}.`;
	return { column: undefined, field: undefined, text, whole: text };
};

const readRow = (
	{ columns }: Pick<Book, 'columns'>,
	{ cells, picked }: Pick<Row, 'cells' | 'picked'>,
	without: ReadonlySet<string> = NOTHING
): Read => {
	const values: Record<string, Values[string]> = {};
	const names: Record<string, string> = {};
	const unread: string[] = [];
	const faults: Fault[] = [];
	let id: string | null = null;
	for (const { at, target, stands } of columns) {
		if (!target || stands._tag !== 'Decided') continue;
		const owner = ownerIn(target);
		if (without.has(owner)) continue;
		const chosen = picked?.[owner];
		if (chosen) {
			names[owner] = chosen.id;
			continue;
		}
		const reading = stands.read(cells[at] ?? '');
		if (reading._tag === 'Empty') continue;
		if (reading._tag === 'Unread') {
			unread.push(owner);
			const { reason } = reading;
			faults.push({ column: at, field: owner, text: reason, whole: `${target.title}: ${reason}` });
		} else if (owner === ID) id = String(reading._tag === 'Value' ? reading.value : reading.name);
		else if (reading._tag === 'Named') names[owner] = reading.name;
		else if (target.field.within) {
			const others = values[owner] as object | undefined;
			values[owner] = { ...others, [target.field.within.code]: reading.value } as Values[string];
		} else values[owner] = reading.value as Values[string];
	}
	return { id: id?.trim() || null, values, names, unread, faults };
};

const ownOf = ({ opened, run }: Book, { line, asNew }: Row) =>
	`${asNew ? run : opened.key}-${line}`;

export const askedOf = (book: Book, row: Row): ImportAsked => {
	const { id, values, names, unread } = readRow(book, row, row.without);
	return { line: row.line, id, own: ownOf(book, row), values, names, unread };
};

const placeOf = ({ columns, takes: { by } }: Book, fields: readonly string[]) => {
	const [path] = fields;
	if (path === undefined) return { column: undefined, field: undefined };
	const [owner = path] = path.split('.');
	const held = columns.filter(({ target, stands }) => target && stands._tag === 'Decided');
	const column =
		held.find(({ target }) => target?.field.id === path) ??
		held.find(({ target }) => target && ownerIn(target) === owner) ??
		(owner === ID ? held.find(({ target }) => target?.field.id === by) : undefined);
	return { column: column?.at, field: owner };
};

const untouchedIn = (
	{ columns, takes }: Book,
	{ cells, picked }: Row,
	{ record, labels }: Pick<ImportChecked, 'record' | 'labels'>
) =>
	columns.flatMap(({ at, target, stands }) => {
		if (!record || !target || stands._tag !== 'Decided') return [];
		const owner = ownerIn(target);
		const isWhole = !target.field.within || target.others.length > 0;
		if (!isWhole || !(owner in record) || picked?.[owner]) return [];
		const today = { value: record[owner], label: labels[owner] };
		const cell = cells[at] ?? '';
		return cell.trim() !== '' && isUntouched(takes.field(owner), cell, today) ? [owner] : [];
	});

const changesAmong = (
	book: Book,
	row: Row,
	today: Pick<ImportChecked, 'record' | 'labels'>,
	fields: readonly string[]
) => {
	if (fields.length === 0) return [];
	const { values } = readRow(book, row);
	const { record } = today;
	const untouched = new Set(untouchedIn(book, row, today));
	return fields.filter(
		(field) =>
			field !== ID &&
			!untouched.has(field) &&
			!(record && field in values && Equal.equals(record[field], values[field]))
	);
};

export const settle = (book: Book, row: Row, answer: ImportChecked): 'settled' | 'again' => {
	const { id, revision, met, how, followed, unique, refusals } = answer;
	const last = row.last?.id === id ? row.last : undefined;
	const record = answer.record && { ...last?.record, ...answer.record };
	const labels = { ...last?.labels, ...answer.labels };
	const read = readRow(book, row, row.without);
	const wide = tooWide(book, row);
	if (revision === null && row.without) {
		row.without = undefined;
		return 'again';
	}
	const without = new Set(row.without);
	const finds = how === 'key' ? book.takes.by : undefined;
	const moved = changedIn(answer);
	if (revision !== null)
		for (const owner of untouchedIn(book, row, answer))
			if (owner !== finds && leadingTo(book.takes.schema, owner, moved).length === 0)
				without.add(owner);
	const isMore = without.size > (row.without?.size ?? 0);
	if (isMore && refusals.length + read.faults.length > 0) {
		row.without = without;
		return 'again';
	}
	const told = refusals.flatMap(({ fields, text }): readonly Fault[] => {
		const isKnown = fields.length > 0 && fields.every((field) => read.unread.includes(field));
		if (isKnown) return [];
		const titles = fields.filter((field) => field !== ID).map(book.takes.titleOf);
		const whole = titles.length > 0 ? `${titles.join(', ')}: ${text}` : text;
		return [{ ...placeOf(book, fields), text, whole }];
	});
	const isNew = revision === null;
	const { by = '' } = book.takes;
	const values = isNew
		? Struct.pick(answer.values, Object.keys(read.names))
		: Struct.omit(answer.values, [...without]);
	const faults = [...(wide ? [wide] : []), ...read.faults, ...told];
	const back = [...(row.dropped ?? []), ...faults.flatMap(({ field }) => field ?? [])];
	const touched = [...Object.keys(values), ...Object.keys(followed), ...back];
	row.checked = {
		id,
		revision,
		met,
		how,
		values,
		record: isNew ? null : record && Struct.pick(record, touched),
		labels: isNew ? {} : Struct.pick(labels, touched),
		followed,
		unique,
		key: isNew || by in answer.values ? (read.values[by] ?? undefined) : undefined,
		faults,
		heldBack: isNew ? [] : changesAmong(book, row, { record, labels }, back)
	};
	book.open.delete(row);
	book.summary = undefined;
	return 'settled';
};

export type Fate = 'open' | 'wrong' | 'new' | 'change' | 'same' | 'there';

const changedIn = ({ values, record }: Pick<Checked, 'values' | 'record'>) =>
	Object.keys(values).filter((field) => !record || !Equal.equals(record[field], values[field]));

const changesIn = ({ unticked }: Book, checked: Checked) =>
	changedIn(checked).every((field) => unticked.has(field))
		? {}
		: Struct.omit(checked.values, [...unticked]);

const isEmpty = (values: object) => {
	for (const _ in values) return false;
	return true;
};

export const fateIn = (book: Book, { checked }: Row): Fate => {
	if (!checked) return 'open';
	const { revision, faults } = checked;
	if (revision !== null && book.way !== 'change') return 'there';
	if (faults.length > 0) return 'wrong';
	if (revision === null) return 'new';
	return isEmpty(changesIn(book, checked)) ? 'same' : 'change';
};

export interface Change {
	readonly field: string;
	readonly isFollowing: boolean;
	readonly rows: number;
	readonly cells: Row['cells'];
	readonly checked: Checked;
}

export interface Group {
	readonly key: string;
	readonly text: string;
	readonly column: number | undefined;
	readonly field: string | undefined;
	readonly rows: readonly Row[];
}

interface Already {
	readonly met: number;
	readonly before: number;
	readonly asNew: number;
	readonly mayBeNew: number;
	readonly stuck: number;
	readonly changes: readonly Change[];
	readonly following: readonly Change[];
}

export interface Summary {
	readonly counts: Readonly<Record<Fate, number>>;
	readonly good: readonly Row[];
	readonly groups: readonly Group[];
	readonly wrong: number;
	readonly already: Already;
	readonly faultsOf: (row: Row) => readonly Fault[];
}

export const summaryOf = (book: Book): Summary => (book.summary ??= summed(book));

const touchedIn = (checked: Checked) =>
	new Set([...(checked.faults.length === 0 ? changedIn(checked) : []), ...checked.heldBack]);

export const movedIn = ({ unticked }: Book, checked: Checked) =>
	changedIn(checked).filter((field) => !unticked.has(field));

export const followingIn = (book: Book, checked: Checked) => {
	if (checked.faults.length > 0) return [];
	const { schema } = book.takes;
	const moved = movedIn(book, checked);
	const led = Object.keys(checked.followed).filter(
		(field) => !moved.includes(field) && leadingTo(schema, field, moved).length > 0
	);
	const copies = led.filter((field) => copiedFrom(schema, field));
	const unused = unusedIn(schema, {
		...checked.record,
		...Struct.pick(checked.values, moved),
		...Struct.pick(checked.followed, copies)
	});
	return led.filter((field) => unused.has(field) || copies.includes(field));
};

export const textAt = ({ takes }: Book, field: string, { record, labels }: Checked) =>
	takes.field(field).text({ value: record?.[field] ?? null, label: labels[field] });

export const followingText = ({ takes }: Book, field: string, { followed }: Checked) =>
	takes.field(field).text({ value: followed[field] ?? null });

const soleIn = ({ unticked }: Book, { unique, record }: Checked) => ({
	...unique,
	...Struct.pick(
		record ?? {},
		[...unticked].filter((field) => field in unique)
	)
});

const summed = (book: Book): Summary => {
	const counts = { open: 0, wrong: 0, new: 0, change: 0, same: 0, there: 0 };
	const { by, schema, titleOf } = book.takes;
	const { unique = [] } = useIn(schema);
	const good: Row[] = [];
	const repeated = new Map<Row, Fault>();
	const groups = new Map<string, { fault: Fault; rows: Row[] }>();
	type Counted = Map<string, { rows: number } & Pick<Change, 'cells' | 'checked'>>;
	const [changes, following]: readonly [Counted, Counted] = [new Map(), new Map()];
	const [keys, ids] = [new Map<unknown, number>(), new Map<string, number>()];
	const taken = new Map<Sole, Map<string, number>>(unique.map((each) => [each, new Map()]));
	let [met, before, asNew, mayBeNew, stuck] = [0, 0, 0, 0, 0];

	const addWrong = (row: Row, fault: Fault) => {
		const text = fault.among ?? fault.text;
		const key = `${fault.column ?? ''}|${text}`;
		const group = groups.get(key);
		if (group) group.rows.push(row);
		else groups.set(key, { fault, rows: [row] });
	};
	const twiceAt = (fields: readonly string[], line: number): Fault => {
		const [first = ID] = fields;
		const held = fields.find((field) => placeOf(book, [field]).column !== undefined) ?? first;
		const titles = fields.map(titleOf).join(' and the ');
		const stand = `The ${titles} ${fields.length === 1 ? 'stands' : 'stand together'}`;
		const text = `${stand} in line ${line.toLocaleString('en')} too.`;
		const among = `${stand} in an earlier line too.`;
		return { ...placeOf(book, [held]), text, whole: text, among };
	};
	const sharedIn = (row: Row, checked: Checked): Fault | undefined => {
		const values = soleIn(book, checked);
		const moved = movedIn(book, checked);
		const prints = [...taken].flatMap(([sole, lines]) => {
			if (checked.revision !== null && !sole.fields.some((field) => moved.includes(field)))
				return [];
			const print = printOf(sole, values);
			return print === undefined ? [] : [{ fields: sole.fields, lines, print }];
		});
		for (const { fields, lines, print } of prints) {
			const line = lines.get(print);
			if (line !== undefined) return twiceAt(fields, line);
		}
		for (const { lines, print } of prints) lines.set(print, row.line);
		return undefined;
	};
	const repeatIn = (row: Row, checked: Checked): Fault | undefined => {
		const { id, key } = checked;
		const byKey = key === undefined ? undefined : keys.get(key);
		const line = byKey ?? ids.get(id);
		if (line === undefined) {
			const shared = sharedIn(row, checked);
			if (shared) return shared;
			if (key !== undefined) keys.set(key, row.line);
			ids.set(id, row.line);
			return undefined;
		}
		return twiceAt([byKey !== undefined || checked.how === 'key' ? (by ?? ID) : ID], line);
	};

	for (const row of book.rows) {
		const { checked } = row;
		let fate = fateIn(book, row);
		if (checked) {
			const isMet = checked.revision !== null;
			if (isMet) met += 1;
			if (isMet && checked.faults.length > 0) stuck += 1;
			if (row.asNew) asNew += 1;
			if (row.asNew || (isMet && checked.id === ownOf(book, row))) before += 1;
			if (row.asNew || (isMet && checked.how === 'file')) mayBeNew += 1;
			if (isMet)
				for (const [among, fields] of [
					[changes, touchedIn(checked)],
					[following, followingIn(book, checked)]
				] as const)
					for (const field of fields) {
						const known = among.get(field);
						if (known) known.rows += 1;
						else among.set(field, { rows: 1, cells: row.cells, checked });
					}
			if (fate === 'new' || fate === 'change') {
				const fault = repeatIn(row, checked);
				if (fault) {
					repeated.set(row, fault);
					fate = 'wrong';
				}
			}
			const [first] = fate === 'wrong' ? [...checked.faults, repeated.get(row)] : [];
			if (first) addWrong(row, first);
			else if (fate !== 'there') good.push(row);
		}
		counts[fate] += 1;
	}
	const byRows = (counted: Counted) =>
		[...counted]
			.map(([field, change]) => ({ field, isFollowing: counted === following, ...change }))
			.sort((a, b) => b.rows - a.rows);
	const already = {
		met,
		before,
		asNew,
		mayBeNew,
		stuck,
		changes: byRows(changes),
		following: byRows(following)
	};
	if (book.open.size === 0 || !book.already) book.already = already;
	return {
		counts,
		good,
		wrong: counts.wrong,
		already: book.already,
		groups: [...groups]
			.map(([key, { fault, rows }]) => ({
				key,
				text: fault.among ?? fault.text,
				column: fault.column,
				field: fault.field,
				rows
			}))
			.sort((a, b) => b.rows.length - a.rows.length),
		faultsOf: (row) => {
			const fault = repeated.get(row);
			return fault ? [fault] : (row.checked?.faults ?? []);
		}
	};
};

export const reasonOf = (faults: readonly Fault[]) => faults.map(({ whole }) => whole).join(' ');

export const writtenIn = ({ columns, secret }: Book, { cells, before, picked = {} }: Row) =>
	cells.map((text, at) => {
		const column = columns[at];
		if (secret.has(at) && !(column && isIn(column))) return '';
		const target = column?.target;
		const named = target && picked[ownerIn(target)];
		return named && before?.[at] === text ? named.id : text;
	});

const rowOf = (book: Book, { faultsOf }: Summary, row: Row): ImportRow => {
	const faults = faultsOf(row);
	const cells = writtenIn(book, row).slice(0, MOST_COLUMNS);
	const { line, checked } = row;
	if (!checked || faults.length > 0)
		return {
			line,
			id: ownOf(book, row),
			revision: null,
			met: [],
			values: {},
			cells,
			reason: reasonOf(faults)
		};
	const { id, revision, met, values } = checked;
	const given = revision === null ? readRow(book, row, row.without).values : {};
	const changes = revision === null ? values : changesIn(book, checked);
	return { line, id, revision, met, values: { ...given, ...changes }, cells, reason: null };
};

const SENT: readonly Fate[] = ['new', 'change', 'wrong'];
const [MOST_IN_PART, MOST_IN_ONE] = [500, 250_000];

export interface Parts {
	readonly count: number;
	readonly good: number;
	readonly at: (part: number) => readonly ImportRow[];
}

export const lengthOf = ({ cells }: Pick<Row, 'cells'>) =>
	cells.reduce((sum, cell) => sum + cell.length, 0);

const partsOf = (book: Book): Parts => {
	const summary = summaryOf(book);
	const { counts } = summary;
	const sent = book.rows.filter((row) => SENT.includes(fateIn(book, row)));
	const starts: number[] = [];
	let [rows, length] = [MOST_IN_PART, 0];
	sent.forEach((row, at) => {
		const more = lengthOf(row);
		if (rows >= MOST_IN_PART || length + more > MOST_IN_ONE) {
			starts.push(at);
			[rows, length] = [0, 0];
		}
		rows += 1;
		length += more;
	});
	return Equal.byReferenceUnsafe({
		count: starts.length,
		good: counts.new + counts.change,
		at: (part) => sent.slice(starts[part], starts[part + 1]).map((row) => rowOf(book, summary, row))
	} satisfies Parts);
};

export const startOf = (book: Book): Start =>
	(book.start ??= {
		id: newRun(),
		existing: book.way === 'change' ? 'change' : 'leaveOut',
		parts: partsOf(book)
	});

export const groupsIn = (book: Book): readonly Group[] => {
	const { groups } = summaryOf(book);
	if (book.held.size === 0) return groups;
	const held = Map.groupBy(book.held, ({ held }) => held);
	const all = new Map([...book.groups, ...groups.map((group) => [group.key, group] as const)]);
	const now = new Map(groups.map(({ key, rows }) => [key, rows]));
	return [...all.values()]
		.map((group) => ({
			...group,
			rows: [
				...(now.get(group.key) ?? []).filter((row) => !book.held.has(row)),
				...(held.get(group.key) ?? [])
			].sort((a, b) => a.line - b.line)
		}))
		.filter(({ rows }) => rows.length > 0)
		.sort((a, b) => b.rows.length - a.rows.length);
};
