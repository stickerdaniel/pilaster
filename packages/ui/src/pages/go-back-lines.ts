import * as Equal from 'effect/Equal';
import { partsChange } from '#repo/core';
import {
	changeBetween,
	copiedFrom,
	idsIn,
	lossTextOf,
	mergedInto,
	namesIn,
	partAt,
	partsById,
	partsHeldIn,
	unusedValueOf,
	useIn,
	type AnyAction,
	type EarlierState,
	type AnyResource,
	type Part,
	type Stay
} from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import {
	accessIn,
	carriedOver,
	draftsOf,
	entriesOf,
	lockedIn,
	misfitsIn,
	nestedIn,
	openIn,
	ownerOf,
	problemsIn,
	sentIn,
	typedIn,
	valueIn,
	wholeTitleOf,
	type Drafts,
	type Entry
} from './entries.ts';
import { causeOf, joined, onlyWhile, willBecome } from './in-use.ts';
import { capital, labelsOf, valuesOf, type AnyRow, type Kit, type Labels } from './kit.ts';

export type Past = EarlierState<AnyResource>;

export interface Held {
	readonly first: AnyRow;
	readonly row: AnyRow;
	readonly newest: AnyRow;
	readonly past: Past;
}

type Picks = Readonly<Record<string, boolean>>;

export interface Chosen {
	readonly out: readonly string[];
	readonly drafts: Drafts;
	readonly labels: Drafts;
	readonly picks: Readonly<Record<string, Picks>>;
}

export interface HeldPart {
	readonly id: string;
	readonly name: string;
	readonly part: Part;
	readonly comes: boolean;
	readonly isToday: boolean;
	readonly isThen: boolean;
	readonly isChanged: boolean;
}

export interface Line {
	readonly id: string;
	readonly owner: string;
	readonly title: string;
	readonly field: AnyBoundField;
	readonly entry: Entry | undefined;
}

export interface Trouble {
	readonly line: string | null;
	readonly message: string;
	readonly isClash: boolean;
}

export interface Told {
	readonly before: string;
	readonly name: string;
	readonly after: string;
}

const LONGEST = 32;

const updateOf = ({ update }: Kit) => update as AnyAction;

const plain = (value: unknown) => (value === undefined || value === '' ? null : value);

const differs = (one: unknown, other: unknown) => !Equal.equals(plain(one), plain(other));

const differsIn = ({ kind }: AnyBoundField, one: unknown, other: unknown) => {
	if (kind !== 'relations') return differs(one, other);
	const { added, removed } = changeBetween(one, other);
	return added.length + removed.length > 0;
};

const entriesFor = (kit: Kit, { record }: AnyRow) =>
	entriesOf(kit, updateOf(kit), record, undefined, true).filter(({ asked }) => asked);

const thenOf = ({ row, past }: Pick<Held, 'row' | 'past'>): AnyRow => ({
	...row,
	record: { ...row.record, ...past.values },
	labels: { ...labelsOf(row), ...labelsOf(past) } as AnyRow['labels']
});

const nameOf = ({ field }: Entry) =>
	field.language ? `${field.title} (${field.language.name})` : wholeTitleOf(field);

export const linesIn = (
	kit: Kit,
	{ first, past }: Pick<Held, 'first' | 'past'>
): readonly Line[] => {
	const then = thenOf({ row: first, past });
	const isBack = (owner: string) => owner in past.values;
	const plainLines = entriesFor(kit, first).flatMap((entry): readonly Line[] => {
		const [owner, { field }] = [ownerOf(entry), entry];
		return isBack(owner) &&
			differsIn(field, valueIn(first.record, field), valueIn(then.record, field))
			? [{ id: field.id, owner, title: nameOf(entry), field, entry }]
			: [];
	});
	const lists = Object.values(kit.inputs(updateOf(kit))).flatMap((field): readonly Line[] => {
		const { id, parts, title } = field;
		return parts && isBack(id) && differs(valuesOf(first.record)[id], valuesOf(then.record)[id])
			? [{ id, owner: id, title, field, entry: undefined }]
			: [];
	});
	const { detail } = kit.resource;
	const placeOf = ({ owner }: Line) => {
		const at = detail.indexOf(owner);
		return at < 0 ? detail.length : at;
	};
	return [...plainLines, ...lists].toSorted((one, other) => placeOf(one) - placeOf(other));
};

const partText = ({ parts, columns }: AnyBoundField, title: unknown, label?: string) => {
	const naming = columns.find(({ id }) => id === parts?.title);
	const text = naming?.text({ value: title, label }) ?? '';
	return (
		text || (label ?? (typeof title === 'string' ? title : '')) || capital(parts?.noun.one ?? '')
	);
};

const partsOf = (kit: Kit, { id, field }: Line, held: Held): readonly HeldPart[] => {
	const { first, newest } = held;
	const [before, then, today] = [first, thenOf(held), newest].map(({ record }) =>
		partsHeldIn(valuesOf(record)[id])
	) as [readonly Part[], readonly Part[], readonly Part[]];
	const merged = mergedInto(kit.resource.schema.fields, valuesOf(newest.record), {
		[id]: partsChange(before, then)
	});
	const coming = partsHeldIn(merged[id]);
	const isIn = (parts: readonly Part[], { id }: Part) => parts.some((each) => each.id === id);
	const others = [...partsById([...today, ...then]).values()];
	return [...coming, ...others.filter((part) => !isIn(coming, part))].map((part) => ({
		id: part.id,
		name: partText(
			field,
			part[field.parts?.title ?? ''],
			namesOfParts(id, held, field.parts?.title ?? '').get(String(part[field.parts?.title ?? '']))
		),
		part,
		comes: isIn(coming, part),
		isThen: isIn(then, part),
		isToday: isIn(today, part),
		isChanged: then.some((each) => each.id === part.id && differs(each, part))
	}));
};

const namesOfParts = (id: string, { newest, past }: Held, column: string) =>
	new Map(
		[past, newest].flatMap((state) => [
			...namesIn(namesIn(labelsOf(state)[id]).get(column)).entries()
		])
	);

const isPicked = ({ id, comes }: HeldPart, picks: Picks = {}) => picks[id] ?? comes;

const textOfParts = (
	{ id, field }: Line,
	held: Held,
	parts: readonly Part[],
	states: ReadonlyArray<readonly Part[]>
) => {
	const title = field.parts?.title ?? '';
	const textIn = (column: string, value: unknown) =>
		namesOfParts(id, held, column).get(String(value));
	return parts
		.map((part) => {
			const twins = states.flatMap((state) => state.filter((each) => each.id === part.id));
			const details = field.columns.flatMap((column) => {
				const value = part[column.id];
				const isApart = twins.some((twin) => differs(value, twin[column.id]));
				if (column.id === title || !isApart) return [];
				const label = textIn(column.id, value);
				return [`${column.title} ${column.text({ value, label }) || 'empty'}`];
			});
			return [partText(field, part[title], textIn(title, part[title])), ...details].join(', ');
		})
		.join('\n');
};

const textOn = ({ field, owner }: Line, state: AnyRow) => {
	const label = labelsOf(state)[owner];
	if (field.kind === 'relations') return [...namesIn(label).values()].join('\n');
	return field.text({ value: valueIn(state.record, field) as never, label });
};

const isList = ({ field, entry }: Line) =>
	!entry || field.kind === 'relations' || field.kind === 'entries';

const textOfDraft = ({ field }: Line, draft: string, label: string | undefined) => {
	const value = field.parse(draft);
	if (field.kind !== 'relations') return field.text({ value: value as never, label });
	const names = namesIn(label);
	return idsIn(value)
		.flatMap((id) => names.get(id) ?? [])
		.join('\n');
};

export const typedAfter = (
	{ entries }: Pick<Plan, 'entries'>,
	{ drafts, labels }: Pick<Chosen, 'drafts' | 'labels'>,
	{ newest }: Held,
	after: AnyRow
) =>
	carriedOver(
		entries.filter(({ field }) => field.id in drafts),
		{ drafts, labels },
		newest,
		after
	);

export const planOf = (
	kit: Kit,
	person: string,
	lines: readonly Line[],
	held: Held,
	chosen: Chosen
) => {
	const { first, row, newest, past } = held;
	const action = updateOf(kit);
	const then = thenOf(held);
	const entries = entriesFor(kit, row);
	const before = draftsOf(entries, newest);
	const old = { drafts: draftsOf(entries, then), labels: labelsOf(then) as Drafts };
	const coming = first === newest ? old : carriedOver(entries, old, first, newest);
	const draftOf = (id: string) => chosen.drafts[id] ?? coming.drafts[id] ?? '';
	const pickedParts = (line: Line) =>
		partsOf(kit, line, held).flatMap((each) =>
			isPicked(each, chosen.picks[line.id]) ? [each.part] : []
		);
	const { schema } = kit.resource;
	const rest = Object.keys(useIn(schema).when).map((id) => [id, unusedValueOf(schema, id)]);
	const atRest = draftsOf(entries, { record: { ...newest.record, ...Object.fromEntries(rest) } });
	const isAtRest = (line: Line) =>
		line.entry ? draftOf(line.id) === atRest[line.id] : pickedParts(line).length === 0;
	const foundWith = (ticked: readonly Line[]) => {
		const mine = Object.fromEntries(
			ticked.flatMap(({ id, entry }) => (entry ? [[id, draftOf(id)]] : []))
		);
		const drafts = { ...before, ...mine };
		const shown = ticked.filter(isAtRest).map(({ owner }) => owner);
		return { drafts, found: accessIn(kit, entries, drafts, person, row, newest, shown) };
	};
	const isTicked = ({ id }: Line) => !chosen.out.includes(id);
	const { emptied = [] } = foundWith(lines.filter(isTicked)).found;
	const isForced = (line: Line) =>
		!isTicked(line) && emptied.includes(line.owner) && isAtRest(line);
	const ticked = lines.filter((line) => isTicked(line) || isForced(line));
	const { drafts, found } = foundWith(ticked);
	const { emptied: emptiedNow = [] } = found;
	const open = openIn(entries, found.now);
	const isUnused = (line: Line) => found.unused?.has(line.owner) && !isAtRest(line);
	const isOpen = (line: Line) =>
		!isUnused(line) && (!line.entry || open.some(({ field }) => field.id === line.id));
	const isNews = (line: Line) => {
		const { id, field, entry } = line;
		if (!entry) return differs(pickedParts(line), partsHeldIn(valuesOf(newest.record)[id]));
		if (field.kind === 'relations')
			return differsIn(field, field.parse(draftOf(id)), valueIn(newest.record, field));
		if (draftOf(id) !== old.drafts[id]) return draftOf(id) !== before[id];
		return differs(valueIn(newest.record, field), valueIn(then.record, field));
	};
	const back = ticked.filter((line) => isOpen(line) && isNews(line));
	const backIds = back.map(({ id }) => id);
	const isBack = ({ field }: Entry) => backIds.includes(field.id);

	const typed = () => {
		const sent = sentIn(entries, backIds, row.record);
		const asked = openIn(sent, found.now);
		const states = [newest, row];
		return {
			...nestedIn(entries, {
				...lockedIn(sent, found, newest.record),
				...typedIn(
					asked.filter((entry) => !isBack(entry)),
					drafts,
					backIds,
					states
				),
				...typedIn(asked.filter(isBack), drafts, backIds, [then, ...states])
			}),
			...Object.fromEntries(
				back.flatMap((line) => (line.entry ? [] : [[line.id, pickedParts(line)]]))
			)
		};
	};

	const causeIn = (field: string) => causeOf(schema, field, found.typedOver) ?? null;

	const hasLine = (id: string) => lines.some((line) => line.id === id);
	const troubles = (): readonly Trouble[] => {
		const { barred = [], needed = [] } = found;
		if (barred.length > 0)
			return barred.map((field) => ({
				line: causeIn(field),
				message: lossTextOf(schema, field),
				isClash: false
			}));
		const own = problemsIn(action, open, drafts, before).filter(({ inputs }) =>
			inputs.some((id) => backIds.includes(id))
		);
		const all = own.length > 0 ? own : misfitsIn(kit, entries, drafts, found, newest.record);
		return all.map(({ inputs, message }) => ({
			line:
				inputs.find((id) => backIds.includes(id) || (needed.includes(id) && hasLine(id))) ?? null,
			message,
			isClash: false
		}));
	};

	const shown = lines.map((line) => {
		const { id, field, entry } = line;
		const draft = draftOf(id);
		const parts = entry ? [] : partsOf(kit, line, held);
		const isFixed = entry
			? id in chosen.drafts && draft !== coming.drafts[id]
			: parts.some((each) => isPicked(each, chosen.picks[id]) !== each.comes);
		const isSame = isOpen(line) && !isFixed && !isNews(line);
		const states = [then, newest].map(({ record }) => partsHeldIn(valuesOf(record)[id]));
		const picked = entry ? [] : pickedParts(line);
		const textOf = (shown: readonly Part[]) => textOfParts(line, held, shown, [...states, picked]);
		return {
			...line,
			isTicked: ticked.includes(line) && isOpen(line) && !isSame,
			isClosed: !isOpen(line),
			isForced: isForced(line),
			told: isUnused(line) ? onlyWhile(schema, line.owner) : undefined,
			isSame,
			isSeen: !entry || valueIn(newest.record, field) !== undefined,
			isFixed,
			draft,
			label: chosen.labels[id] ?? coming.labels[line.owner] ?? '',
			today: entry ? textOn(line, newest) : textOf(states[1] ?? []),
			earlier: !entry
				? textOf(picked)
				: isList(line)
					? textOfDraft(line, coming.drafts[id] ?? '', coming.labels[id])
					: textOn(line, then),
			typed: entry ? field.textOf(draft, chosen.labels[id] ?? coming.labels[line.owner]) : '',
			parts,
			picked: picked.map((part) => part.id)
		};
	});

	return {
		action,
		entries,
		open,
		drafts: { ...drafts, ...chosen.drafts },
		back: backIds,
		causeIn,
		emptied: emptiedNow.filter((owner) => !back.some((line) => line.owner === owner)),
		titleOf: (owner: string) => kit.field(owner).title,
		ends: (owners: readonly string[]) => willBecome(kit, owners),
		record: valuesOf(newest.record),
		stored: Object.fromEntries(
			back.flatMap((line) =>
				isList(line) ? [[line.owner, valuesOf(newest.record)[line.owner]]] : []
			)
		),
		lines: shown,
		labels: {
			...Object.fromEntries(
				back.flatMap(({ owner }) => {
					const label = coming.labels[owner];
					return labelsOf(past)[owner] === undefined || label === undefined ? [] : [[owner, label]];
				})
			),
			...Object.fromEntries(
				back.flatMap(({ id }) => (chosen.labels[id] ? [[id, chosen.labels[id]]] : []))
			)
		} as Labels,
		typed,
		troubles
	};
};
export type Plan = ReturnType<typeof planOf>;
export type ShownLine = Plan['lines'][number];

const isShort = (text: string) => text.length <= LONGEST && !text.includes('\n');

const stays = ({ title, today, isSeen }: ShownLine) =>
	today === '' && isSeen
		? `${title} will stay empty`
		: today !== '' && isShort(today)
			? `${title} will stay ${today}`
			: `${title} will stay as it is today`;

const becomes = ({ title, typed }: ShownLine) =>
	typed === ''
		? `${title} will become empty.`
		: isShort(typed)
			? `${title} will become ${typed}.`
			: `${title} will become what you typed.`;

const partsTold = ({ field, parts, picked }: ShownLine) => {
	const apart = parts.filter(({ id, isThen, isChanged }) =>
		picked.includes(id) ? !isThen || isChanged : isThen
	);
	const [only] = apart;
	if (!only) return [];
	if (apart.length > 1)
		return [`${apart.length} ${field.parts?.noun.other ?? 'entries'} will differ from that day.`];
	if (picked.includes(only.id))
		return [`${only.name} will stay ${only.isChanged ? 'as it is today' : 'too'}.`];
	return [`${only.name} will ${only.isToday ? 'be removed' : 'not come back'}.`];
};

export const wordsOn = ({ lines, emptied, ends }: Plan, refused: readonly string[]) => {
	if (lines.every(({ isSame }) => isSame)) return '';
	const out = lines.filter(({ isTicked, owner }) => !isTicked && !emptied.includes(owner));
	const isRefused = ({ id }: ShownLine) => refused.includes(id);
	const [wrong, left] = [out.filter(isRefused), out.filter((line) => !isRefused(line))];
	const fixed = lines.filter(({ isTicked, isFixed, entry }) => isTicked && isFixed && entry);
	const picked = lines.filter(({ isTicked, entry }) => isTicked && !entry);
	const [firstWrong, firstLeft, firstFixed] = [wrong[0], left[0], fixed[0]];
	return [
		...(firstWrong
			? [
					wrong.length === 1
						? `${stays(firstWrong)}${firstWrong.isClosed ? '' : ' unless you correct it'}.`
						: `${wrong.length} values will stay as they are today unless you correct them.`
				]
			: []),
		...(firstLeft
			? [
					left.length === 1
						? `${stays(firstLeft)}.`
						: `${left.length} values will stay as they are today.`
				]
			: []),
		...(firstFixed
			? [
					fixed.length === 1
						? becomes(firstFixed)
						: `${fixed.length} values will become what you typed.`
				]
			: []),
		...picked.flatMap(partsTold),
		...ends(emptied)
	].join(' ');
};

const ARCHIVED = ' is archived now.';
const DELETED = ' is deleted now.';

const goneTold = (kit: Kit, newest: AnyRow, { field: path, part, now, ...stay }: Stay): Told => {
	const name = now === 'deleted' ? undefined : stay.name;
	const [owner = '', id, column] = path.split('.');
	const field = kit.field(owner);
	const reason = now
		? ARCHIVED
		: [field, ...field.columns.filter((each) => each.id === column)].some(
					({ kind }) => kind === 'file'
			  )
			? DELETED
			: ' can no longer be chosen.';
	const lost = (before: string): Told =>
		name === undefined
			? {
					before: now === 'deleted' ? `${before} The earlier one${DELETED}` : before,
					name: '',
					after: ''
				}
			: { before: `${before} `, name, after: reason };
	const value = valuesOf(newest.record)[owner];
	if (id === undefined && field.kind === 'relations')
		return name === undefined
			? {
					before:
						now === 'deleted'
							? 'One entry is deleted now and will not come back.'
							: 'One entry will not come back.',
					name: '',
					after: ''
				}
			: { before: '', name, after: reason.replace(/\.$/, ' and will not come back.') };
	if (id === undefined) {
		const today = field.text({ value: value as never, label: labelsOf(newest)[owner] });
		return lost(today === '' ? 'It will stay empty.' : `${today} will stay.`);
	}
	const title = partText(field, part, typeof part === 'string' ? part : undefined);
	if (column === undefined) return lost(`${title} will not come back.`);
	const about = field.columns.find((each) => each.id === column)?.title ?? column;
	const isToday = partsHeldIn(value).some((each) => each.id === partAt(path));
	return lost(`${about} of ${title} will ${isToday ? 'stay as it is today' : 'be empty'}.`);
};

export const staysIn = (kit: Kit, { newest, past }: Held, { lines, emptied }: Plan) => {
	const gone = past.stays.filter(({ why }) => why === 'gone');
	const owners = [...new Set(gone.map(({ field }) => field.split('.')[0] ?? field))];
	const others = past.stays.filter(
		({ field, why }) => why !== 'gone' && why !== 'copied' && !emptied.includes(field)
	);
	const copies = Map.groupBy(
		past.stays.filter(({ why }) => why === 'copied'),
		({ field }) => copiedFrom(kit.resource.schema, field)?.[0] ?? ''
	);
	const follows = [...copies].flatMap(([reference, among]) =>
		lines.some(({ owner, isTicked }) => owner === reference && isTicked)
			? [
					`${joined(among.map(({ field }) => kit.field(field).title))} will follow ${kit.field(reference).title}, with the ${among.length === 1 ? 'value' : 'values'} of today.`
				]
			: []
	);
	const titles = [...new Set(others.map(({ field }) => kit.field(field).title))];
	return {
		gone: owners.map((owner) => ({
			owner,
			title: kit.field(owner).title,
			told: gone
				.filter(({ field }) => (field.split('.')[0] ?? field) === owner)
				.map((stay) => goneTold(kit, newest, stay))
		})),
		words: [
			...(titles.length === 0
				? []
				: [`${joined(titles)} will stay as ${titles.length === 1 ? 'it is' : 'they are'} today.`]),
			...follows
		].join(' ')
	};
};

export const lineAt = (lines: readonly Line[], at: readonly string[]) =>
	lines.find(({ id }) => at.some((path) => path === id || path.startsWith(`${id}.`)))?.id ?? null;

export const isInline = ({ field, entry }: Line) =>
	entry !== undefined && field.size === 'short' && !field.relation && field.kind !== 'file';

export const mayCorrect = ({ field }: Line) => field.kind !== 'file';
