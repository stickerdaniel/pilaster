import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	Button,
	ChevronDownIcon,
	CircleCheckIcon,
	cn,
	Icon,
	Input,
	Select
} from '#repo/components/internal';
import { folded, labelOf, unguarded } from '#repo/core/internal';
import { Picker, type ReadChoices } from '#repo/fields/internal';
import type { Kit } from '../pages/kit.ts';
import {
	fateIn,
	followingIn,
	followingText,
	movedIn,
	type Book,
	type ChoiceForAll,
	type Entered,
	type Fault,
	type Group,
	type Named,
	type Row
} from './book.ts';
import { readText } from './columns-view.ts';
import { counted, named, number, SIDES, TRIGGERS } from './frame.ts';
import { isIn, ownerIn, type FileColumn } from './takes.ts';

const MOST_COLUMNS = 8;
const FEW = 8;
const FIRST = 5;
export const FIRST_GOOD = 20;
export const MORE = 50;

export interface RowsSeen {
	readonly book: Book;
	readonly kit: Kit;
	readonly faultsOf: (row: Row) => readonly Fault[];
}

const CELLS = 'items-center gap-x-3';
const LINE = 'w-15 shrink-0 truncate max-md:w-10';
const CELL = 'min-w-0 flex-1';
const WIDE = 'hidden lg:block';

const leadersIn = ({ columns, takes: { by } }: Book, title: string) =>
	[title, by, 'id'].flatMap(
		(id) =>
			columns.find((column) => isIn(column) && column.target && ownerIn(column.target) === id) ?? []
	);

export const isRowWith = (book: Book, title: string, typed: string) => {
	const sought = folded(typed).trim();
	const leaders = leadersIn(book, title);
	return ({ line, cells }: Row) =>
		[String(line), ...leaders.map(({ at }) => folded(cells[at] ?? ''))].some((text) =>
			text.includes(sought)
		);
};

const columnsFor = (seen: RowsSeen, faulty: ReadonlySet<number>) => {
	const going = seen.book.columns.filter(isIn);
	const first = new Set([
		...leadersIn(seen.book, seen.kit.resource.title).map(({ at }) => at),
		...faulty,
		...going.map(({ at }) => at)
	]);
	const chosen = new Set([...first].slice(0, Math.max(MOST_COLUMNS, faulty.size)));
	return seen.book.columns.filter(({ at }) => chosen.has(at));
};

const cellOf = <Msg>(
	h: Html.H<Msg>,
	{ takes }: Book,
	{ target, stands }: FileColumn,
	text: string
): View.Input<Msg> => {
	if (!target || stands._tag !== 'Decided') return unguarded(text);
	const reading = stands.read(text);
	const field = takes.field(ownerIn(target));
	if (reading._tag === 'Value' && field.as === 'badge')
		return field.display(h, { value: reading.value });
	return readText(takes, target, reading, unguarded(text));
};

const headOf = <Msg>(
	h: Html.H<Msg>,
	columns: readonly FileColumn[],
	last?: string
): View.Content<Msg> =>
	h.div
		.key('head')
		.class(cn(CELLS, SIDES, 'hidden h-10 border-t bg-muted font-medium lg:flex'))
		.attr('role', 'row')
		.children(
			h.span.attr('role', 'columnheader').class(LINE).children('Line'),
			columns.map(({ at, target, head }) =>
				h.span
					.key(`${at}`)
					.class(cn(CELL, 'truncate'))
					.attr('role', 'columnheader')
					.children(target?.title ?? head)
			),
			last !== undefined &&
				h.span.attr('role', 'columnheader').class(cn(CELL, 'truncate')).children(last)
		);

const ROW = 'min-h-13 border-t py-1.5';

const lineCell = <Msg>(h: Html.H<Msg>, { line }: Row) =>
	h.span
		.attr('role', 'cell')
		.class(cn(LINE, 'text-muted-foreground tabular-nums'))
		.children(number(line));

const nameCell = <Msg>(
	h: Html.H<Msg>,
	{ book, kit }: RowsSeen,
	{ cells }: Row,
	without: ReadonlySet<number>
) => {
	const [first] = leadersIn(book, kit.resource.title).filter(
		({ at }) => !without.has(at) && (cells[at] ?? '').trim() !== ''
	);
	const isTitle = first?.target && ownerIn(first.target) === kit.resource.title;
	return h.span
		.attr('role', 'cell')
		.class(cn(CELL, 'truncate lg:hidden', !isTitle && 'text-muted-foreground'))
		.children(
			first && `${isTitle ? '' : `${first.target?.title} `}${unguarded(cells[first.at] ?? '')}`
		);
};

const moreButton = <Msg>(h: Html.H<Msg>, left: number, what: string, onPress: Msg) =>
	h.div
		.key('more')
		.class(cn('border-t py-1.5', SIDES))
		.children(
			Button(h, {
				variant: 'ghost',
				size: 'sm',
				class: '-ml-2.75 text-muted-foreground max-md:h-10',
				onPress
			})
				.attr('aria-label', `Show ${number(Math.min(left, MORE))} more: ${what}`)
				.children(`Show ${number(Math.min(left, MORE))} more`, Icon(h, ChevronDownIcon))
		);

export const happensTo = (book: Book, row: Row) => {
	const { checked } = row;
	const fate = fateIn(book, row);
	if (fate === 'new') return 'New';
	if (fate !== 'change' || !checked) return 'Will stay as it is';
	const { titleOf } = book.takes;
	const following = followingIn(book, checked).map((field) => ({
		title: titleOf(field),
		text: followingText(book, field, checked)
	}));
	const emptied = named(following.flatMap(({ title, text }) => (text === '' ? title : [])));
	const set = named(following.flatMap(({ title, text }) => (text ? `${title} to ${text}` : [])));
	const others = [emptied && `empty ${emptied}`, set && `set ${set}`].filter((each) => each !== '');
	const rest = others.map((each, at) => `, ${at === others.length - 1 ? 'and ' : ''}${each}`);
	return `Will change ${named(movedIn(book, checked).map(titleOf))}${rest.join('')}`;
};

export const goodRows = <Msg>(
	h: Html.H<Msg>,
	seen: RowsSeen,
	{
		rows,
		shown,
		onMore
	}: { readonly rows: readonly Row[]; readonly shown: number; readonly onMore: Msg }
): View.Content<Msg> => {
	const columns = columnsFor(seen, new Set());
	const left = rows.length - shown;
	return h.div.key('good').children(
		h.div.attrs({ role: 'table', 'aria-label': 'Good rows' }).children(
			headOf(h, columns, 'What happens'),
			rows.slice(0, shown).map((row) =>
				h.div
					.key(`${row.line}`)
					.class(cn('flex', CELLS, SIDES, ROW))
					.attr('role', 'row')
					.children(
						lineCell(h, row),
						nameCell(h, seen, row, new Set()),
						columns.map((column) =>
							h.span
								.key(`${column.at}`)
								.attr('role', 'cell')
								.class(cn(CELL, WIDE, 'truncate'))
								.children(cellOf(h, seen.book, column, row.cells[column.at] ?? ''))
						),
						h.span
							.key('happens')
							.attr('role', 'cell')
							.class(cn(CELL, 'text-pretty wrap-anywhere text-muted-foreground'))
							.children(happensTo(seen.book, row))
					)
			)
		),
		left > 0 && moreButton(h, left, 'good rows', onMore)
	);
};

const choicesOf = ({ takes }: Book, { target }: FileColumn) => {
	if (!target) return undefined;
	const { field } = target;
	if (field.kind === 'boolean')
		return [true, false].map((value) => takes.field(field.id).text({ value }));
	return field.kind === 'choice'
		? field.choices.map((value) => {
				const label = labelOf(field, value);
				const isShared = field.choices.some(
					(other) => other !== value && labelOf(field, other) === label
				);
				return isShared ? value : label;
			})
		: undefined;
};

const picksFrom = (book: Book, column: FileColumn) =>
	column.target?.field.kind === 'relation' &&
	(column.target.field.offered || column.target.field.follows.length === 0)
		? 'records'
		: choicesOf(book, column);

const controlOf = <Msg>(
	h: Html.H<Msg>,
	{ book, kit }: RowsSeen,
	{
		id,
		column,
		text,
		picked,
		label,
		invalid,
		describedBy,
		onEnter
	}: {
		readonly id: string;
		readonly column: FileColumn;
		readonly text: string;
		readonly picked?: Named | undefined;
		readonly label: string;
		readonly invalid: boolean;
		readonly describedBy?: string | undefined;
		readonly onEnter: (entered: Entered) => Msg;
	}
): View.Content<Msg, ReadChoices> => {
	const { at, target } = column;
	const field = target ? ownerIn(target) : '';
	const picks = picksFrom(book, column);
	const shown = unguarded(text);
	if (picks === 'records' && target)
		return h.div.key(id).children(
			h.label.attr('for', id).class('sr-only').children(label),
			Picker(h, {
				key: 'pick',
				props: {
					id,
					resource: kit.whole.resourceName,
					form: 'import',
					field,
					follows: undefined,
					title: label,
					placeholder: shown.trim() || `Choose ${target.title.toLowerCase()}`,
					optional: false,
					avatars: false,
					languages: [],
					value: picked?.id ?? '',
					label: picked?.label ?? '',
					disabled: false,
					readonly: false,
					invalid,
					describedBy,
					autofocus: false,
					opens: false
				},
				onEmit: {
					Opened: () => undefined,
					Picked: ({ choice }) =>
						onEnter({
							column: at,
							field,
							text: choice.label || choice.id,
							named: { id: choice.id, label: choice.label || choice.id }
						})
				}
			})
		);
	if (Array.isArray(picks))
		return Select(h, {
			key: id,
			props: {
				id,
				label,
				placeholder: shown.trim() || 'Choose one',
				items: picks.map((word) => ({ value: word, label: word })),
				value: picks.includes(shown) ? shown : null,
				invalid,
				describedBy,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onEnter({ column: at, field, text: value }) }
		});
	return Input(h, { class: 'max-md:h-10', props: {} })
		.key(id)
		.attrs({
			id,
			value: shown,
			'aria-label': label,
			'aria-invalid': invalid ? 'true' : undefined,
			'aria-describedby': describedBy,
			autocomplete: 'off',
			spellcheck: 'false',
			inputmode: ['number', 'money'].includes(target?.field.kind ?? '') ? 'decimal' : undefined
		})
		.on('change', ({ value }) => onEnter({ column: at, field, text: value }));
};

export interface GroupOn<Msg> {
	readonly Corrected: (corrected: {
		readonly group: Group;
		readonly row: Row;
		readonly entered: Entered;
	}) => Msg;
	readonly ChoseForAll: (chosen: {
		readonly choice: Pick<ChoiceForAll, 'key' | 'rows' | 'from'>;
		readonly entered: Entered;
	}) => Msg;
	readonly ShowedMore: (more: { readonly key: string; readonly first: number }) => Msg;
}

export const wrongRows = <Msg>(
	h: Html.H<Msg>,
	seen: RowsSeen,
	{
		groups,
		shown,
		on
	}: {
		readonly groups: readonly Group[];
		readonly shown: Readonly<Record<string, number>>;
		readonly on: GroupOn<Msg>;
	}
): View.Content<Msg, ReadChoices> => {
	const { book } = seen;
	const faulty = new Set(groups.flatMap(({ column }) => column ?? []));
	const columns = columnsFor(seen, faulty);

	const rowOf = (group: Group, row: Row) => {
		const faults = seen.faultsOf(row);
		const { before, held } = row;
		const isChanged = (at: number) =>
			held !== undefined && before !== undefined && (before[at] ?? '') !== (row.cells[at] ?? '');
		const picks = ({ target }: FileColumn) =>
			held !== undefined && target !== undefined && row.picked?.[ownerIn(target)] !== undefined;
		const wrong = new Set(faults.flatMap(({ column }) => column ?? []));
		const fixes = columns.filter(
			(column) => wrong.has(column.at) || isChanged(column.at) || picks(column)
		);
		const main =
			fixes.find(({ at }) => at === group.column) ?? fixes.find(({ at }) => wrong.has(at));
		const fixed = new Set(fixes.map(({ at }) => at));
		const notes = faults.filter(({ text, among }) => among !== undefined || text !== group.text);
		const noteId = `import-note-${row.line}`;
		return h.div
			.key(`${row.line}`)
			.class(cn(SIDES, ROW))
			.children(
				h.div
					.class(cn('flex', CELLS))
					.attr('role', 'row')
					.children(
						lineCell(h, row),
						nameCell(h, seen, row, new Set(main ? [main.at] : [])),
						columns.map((column) => {
							const { at, target, head } = column;
							const text = row.cells[at] ?? '';
							const cell = h.div.key(`${at}`).attr('role', 'cell');
							if (!fixed.has(at))
								return cell
									.class(cn(CELL, WIDE, 'truncate'))
									.children(cellOf(h, book, column, text));
							const isGood = row.checked !== undefined && !wrong.has(at);
							return cell
								.class(
									cn(
										CELL,
										TRIGGERS,
										'relative',
										at !== main?.at && WIDE,
										isGood && '[&_[data-slot$=trigger]]:pr-8 [&_[data-slot=input]]:pr-8'
									)
								)
								.children(
									controlOf(h, seen, {
										id: `import-${row.line}-${at}`,
										column,
										text,
										picked: target && row.picked?.[ownerIn(target)],
										label: `${target?.title ?? head}, line ${number(row.line)}`,
										invalid: wrong.has(at),
										describedBy: notes.length > 0 ? noteId : undefined,
										onEnter: (entered) => on.Corrected({ group, row, entered })
									}),
									isGood &&
										h.span
											.key('good')
											.class('pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2')
											.children(
												Icon(h, CircleCheckIcon, 'size-4 text-success'),
												h.span.class('sr-only').children('Good now')
											)
								);
						})
					),
				notes.length > 0 &&
					h.div
						.key('note')
						.class('flex gap-x-3 pt-1')
						.children(
							h.span.class(LINE),
							h.p
								.id(noteId)
								.class('min-w-0 flex-1 text-pretty wrap-anywhere text-muted-foreground')
								.children(notes.map(({ whole }) => whole).join(' '))
						)
			);
	};

	const allOf = (group: Group): View.Input<Msg, ReadChoices> => {
		const { rows, key, column: at } = group;
		const column = columns.find((each) => each.at === at);
		const from = rows[0]?.cells[at ?? -1];
		if (!column || from === undefined || rows.length < 2) return false;
		const isOne = rows.every(({ cells, held }) => held === undefined && cells[column.at] === from);
		if (!isOne || picksFrom(book, column) === undefined) return false;
		return h.div
			.key('all')
			.class(cn(TRIGGERS, 'w-full sm:w-64'))
			.children(
				controlOf(h, seen, {
					id: `import-all-${key}`,
					column,
					text: `Choose one for all ${number(rows.length)}`,
					label: `${column.target?.title} for all ${counted(rows.length, 'row')} with ${from}`,
					invalid: false,
					onEnter: (entered) => on.ChoseForAll({ choice: { key, rows, from }, entered })
				})
			);
	};

	return h.div
		.key('wrong')
		.attrs({ role: 'table', 'aria-label': 'Rows to correct' })
		.children(
			headOf(h, columns),
			groups.map((group) => {
				const { key, text, rows } = group;
				const most = shown[key] ?? (rows.length <= FEW ? FEW : FIRST);
				const wrong = rows.filter((row) => seen.faultsOf(row).length > 0).length;
				return h.div
					.key(key)
					.attr('role', 'rowgroup')
					.children(
						h.div
							.class(
								cn(
									SIDES,
									'flex min-h-13 flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t bg-muted/50 py-2'
								)
							)
							.children(
								h.h3
									.class('min-w-0 font-medium text-pretty wrap-anywhere')
									.children(
										text,
										h.span
											.class('ml-2 font-normal text-muted-foreground tabular-nums')
											.children(wrong === 0 ? 'All good now' : counted(wrong, 'row'))
									),
								allOf(group)
							),
						rows.slice(0, most).map((row) => rowOf(group, row)),
						rows.length > most &&
							moreButton(h, rows.length - most, text, on.ShowedMore({ key, first: most }))
					);
			})
		);
};

export const choicesView = <Msg>(
	h: Html.H<Msg>,
	seen: RowsSeen,
	{
		changing,
		onChange,
		onChoose
	}: {
		readonly changing: string | null;
		readonly onChange: (key: string) => Msg;
		readonly onChoose: GroupOn<Msg>['ChoseForAll'];
	}
): View.Input<Msg, ReadChoices> =>
	seen.book.choices.length > 0 &&
	h.ul.key('choices').children(
		seen.book.choices.map((choice) => {
			const { key, from, to, rows, column: at } = choice;
			const column = seen.book.columns.find((each) => each.at === at);
			return h.li
				.key(key)
				.class(cn(SIDES, 'flex min-h-13 flex-wrap items-center gap-x-2.5 gap-y-2 border-t py-2'))
				.children(
					Icon(h, CircleCheckIcon, 'size-4 shrink-0 text-success'),
					h.p
						.class('min-w-0 flex-1 text-pretty wrap-anywhere')
						.children(
							h.span
								.class('font-medium')
								.children(`${from.trim() === '' ? 'An empty cell' : from} is ${to}`),
							h.span.class('text-muted-foreground').children(` in ${counted(rows.length, 'row')}`)
						),
					changing === key && column
						? h.div
								.key('choose')
								.class(cn(TRIGGERS, 'w-full sm:w-64'))
								.children(
									controlOf(h, seen, {
										id: `import-change-${key}`,
										column,
										text: to,
										label: `${column.target?.title} for all ${counted(rows.length, 'row')} with ${from}`,
										invalid: false,
										onEnter: (entered) => onChoose({ choice, entered })
									})
								)
						: Button(h, {
								variant: 'outline',
								size: 'default',
								class: 'max-md:h-10',
								onPress: onChange(key)
							})
								.key('change')
								.attr('aria-label', `Change what ${from} is`)
								.children('Change')
				);
		})
	);
