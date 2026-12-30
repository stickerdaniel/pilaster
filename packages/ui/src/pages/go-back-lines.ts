import * as Equal from 'effect/Equal';
import { partsChange } from '#repo/core';
import {
	changeBetween,
	mergedInto,
	namesIn,
	partAt,
	partsById,
	partsHeldIn,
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
import { capital, labelsOf, valuesOf, type AnyRow, type Kit, type Labels } from './kit.ts';

export type Past = EarlierState<AnyResource>;

export interface Held {
	readonly first: AnyRow;
	readonly row: AnyRow;
	readonly newest: AnyRow;
	readonly past: Past;
}

export interface Chosen {
	readonly out: readonly string[];
	readonly drafts: Drafts;
	readonly labels: Drafts;
	readonly turned: Readonly<Record<string, readonly string[]>>;
}

export interface HeldPart {
	readonly id: string;
	readonly name: string;
	readonly part: Part;
	readonly comes: boolean;
	readonly isToday: boolean;
	readonly isThen: boolean;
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

const and = new Intl.ListFormat('en');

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

const nameOfPart = (field: AnyBoundField, part: Part, labels: Labels) => {
	const title = part[field.parts?.title ?? ''];
	const names = namesIn(namesIn(labels[field.id]).get(field.parts?.title ?? ''));
	return partText(field, title, names.get(String(title)));
};

const partsOf = (kit: Kit, { id, field }: Line, held: Held): readonly HeldPart[] => {
	const { first, row, past } = held;
	const [before, then, today] = [first, thenOf(held), row].map(({ record }) =>
		partsHeldIn(valuesOf(record)[id])
	) as [readonly Part[], readonly Part[], readonly Part[]];
	const merged = () =>
		mergedInto(kit.resource.schema.fields, valuesOf(row.record), {
			[id]: partsChange(before, then)
		})[id];
	const coming = first === row ? then : partsHeldIn(merged());
	const isIn = (parts: readonly Part[], { id }: Part) => parts.some((each) => each.id === id);
	const others = [...partsById([...today, ...then]).values()];
	return [...coming, ...others.filter((part) => !isIn(coming, part))].map((part) => ({
		id: part.id,
		name: nameOfPart(field, part, labelsOf(isIn(then, part) ? past : row)),
		part,
		comes: isIn(coming, part),
		isThen: isIn(then, part),
		isToday: isIn(today, part)
	}));
};

const isPicked = ({ id, comes }: HeldPart, turned: readonly string[] = []) =>
	comes !== turned.includes(id);

const partTexts = ({ id, field }: Line, state: AnyRow, other: AnyRow) => {
	const others = partsById(partsHeldIn(valuesOf(other.record)[id]));
	const names = namesIn(labelsOf(state)[id]);
	return partsHeldIn(valuesOf(state.record)[id]).map((part) => {
		const twin = others.get(part.id);
		const details = field.columns.flatMap((column) => {
			const value = part[column.id];
			if (!twin || column.id === field.parts?.title || !differs(value, twin[column.id])) return [];
			const label = namesIn(names.get(column.id)).get(String(value));
			return [`${column.title} ${column.text({ value, label }) || 'empty'}`];
		});
		return [nameOfPart(field, part, labelsOf(state)), ...details].join(', ');
	});
};

const textOn = (line: Line, state: AnyRow, other: AnyRow) => {
	const { field, owner, entry } = line;
	if (!entry) return partTexts(line, state, other).join('\n');
	const label = labelsOf(state)[owner];
	const value = valueIn(state.record, field);
	if (field.kind === 'relations') return [...namesIn(label).values()].join('\n');
	return field.text({ value: value as never, label });
};

const isFixed = ({ id, entry }: Line, { drafts, turned }: Chosen, coming: Drafts) =>
	entry ? id in drafts && drafts[id] !== coming[id] : (turned[id] ?? []).length > 0;

export const typedAfter = (
	{ entries }: Pick<Plan, 'entries'>,
	{ drafts, labels }: Pick<Chosen, 'drafts' | 'labels'>,
	{ row }: Held,
	after: AnyRow
) =>
	carriedOver(
		entries.filter(({ field }) => field.id in drafts),
		{ drafts, labels },
		row,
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
	const coming = first === row ? old : carriedOver(entries, old, first, row);
	const ticked = lines.filter(({ id }) => !chosen.out.includes(id));
	const draftOf = (id: string) => chosen.drafts[id] ?? coming.drafts[id] ?? '';
	const mine = Object.fromEntries(
		ticked.flatMap(({ id, entry }) => (entry ? [[id, draftOf(id)]] : []))
	);
	const drafts = { ...before, ...mine };
	const found = accessIn(kit, entries, drafts, person, row, newest);
	const open = openIn(entries, found.now);
	const isOpen = ({ id, entry }: Line) => !entry || open.some(({ field }) => field.id === id);
	const pickedParts = (line: Line) =>
		partsOf(kit, line, held).flatMap((each) =>
			isPicked(each, chosen.turned[line.id]) ? [each.part] : []
		);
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

	const troubles = (): readonly Trouble[] => {
		const own = problemsIn(action, open, drafts, before).filter(({ inputs }) =>
			inputs.some((id) => backIds.includes(id))
		);
		const all = own.length > 0 ? own : misfitsIn(kit, entries, drafts, found, newest.record);
		return all.map(({ inputs, message }) => ({
			line: inputs.find((id) => backIds.includes(id)) ?? null,
			message,
			isClash: false
		}));
	};

	const shown = lines.map((line) => {
		const { id, field, entry } = line;
		const isTicked = !chosen.out.includes(id) && isOpen(line);
		const draft = draftOf(id);
		const parts = entry ? [] : partsOf(kit, line, held);
		return {
			...line,
			isTicked,
			isClosed: !chosen.out.includes(id) && !isOpen(line),
			isFixed: isFixed(line, chosen, coming.drafts),
			draft,
			label: chosen.labels[id] ?? coming.labels[line.owner] ?? '',
			today: textOn(line, newest, then),
			earlier: textOn(line, then, newest),
			typed: entry ? field.textOf(draft, chosen.labels[id]) : '',
			parts,
			picked: parts.flatMap((each) => (isPicked(each, chosen.turned[id]) ? [each.id] : []))
		};
	});

	return {
		action,
		entries,
		open,
		drafts: { ...drafts, ...chosen.drafts },
		back: backIds,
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

const stays = ({ title, today }: ShownLine) =>
	today === ''
		? `${title} will stay empty`
		: isShort(today)
			? `${title} will stay ${today}`
			: `${title} will stay as it is today`;

const becomes = ({ title, typed }: ShownLine) =>
	typed === ''
		? `${title} will become empty.`
		: isShort(typed)
			? `${title} will become ${typed}.`
			: `${title} will become what you typed.`;

const partsTold = ({ field, parts, picked }: ShownLine) => {
	const apart = parts.filter(({ id, isThen }) => picked.includes(id) !== isThen);
	const [only] = apart;
	if (!only) return [];
	if (apart.length > 1)
		return [`${apart.length} ${field.parts?.noun.other ?? 'entries'} will differ from that day.`];
	if (picked.includes(only.id)) return [`${only.name} will stay too.`];
	return [`${only.name} will ${only.isToday ? 'be removed' : 'not come back'}.`];
};

export const wordsOn = ({ lines }: Plan, refused: readonly string[]) => {
	const out = lines.filter(({ isTicked }) => !isTicked);
	const isRefused = ({ id }: ShownLine) => refused.includes(id);
	const [wrong, left] = [out.filter(isRefused), out.filter((line) => !isRefused(line))];
	const fixed = lines.filter(({ isTicked, isFixed, entry }) => isTicked && isFixed && entry);
	const picked = lines.filter(({ isTicked, entry }) => isTicked && !entry);
	const [firstWrong, firstLeft, firstFixed] = [wrong[0], left[0], fixed[0]];
	return [
		...(firstWrong
			? [
					wrong.length === 1
						? `${stays(firstWrong)} unless you correct it.`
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
		...picked.flatMap(partsTold)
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

export const staysIn = (kit: Kit, { newest, past }: Held) => {
	const gone = past.stays.filter(({ why }) => why === 'gone');
	const owners = [...new Set(gone.map(({ field }) => field.split('.')[0] ?? field))];
	const others = past.stays.filter(({ why }) => why !== 'gone');
	const titles = [...new Set(others.map(({ field }) => kit.field(field).title))];
	return {
		gone: owners.map((owner) => ({
			owner,
			title: kit.field(owner).title,
			told: gone
				.filter(({ field }) => (field.split('.')[0] ?? field) === owner)
				.map((stay) => goneTold(kit, newest, stay))
		})),
		words:
			titles.length === 0
				? ''
				: `${and.format(titles)} will stay as ${titles.length === 1 ? 'it is' : 'they are'} today.`
	};
};

export const lineAt = (lines: readonly Line[], at: readonly string[]) =>
	lines.find(({ id }) => at.some((path) => path === id || path.startsWith(`${id}.`)))?.id ?? null;

export const isInline = ({ field, entry }: Line) =>
	entry !== undefined && field.size === 'short' && !field.relation && field.kind !== 'file';

export const mayCorrect = ({ field }: Line) => field.kind !== 'file';
