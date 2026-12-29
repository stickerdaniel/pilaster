import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, CircleAlertIcon, cn, Icon, RadioGroup, Select } from '#repo/components/internal';
import type { Kit } from '../pages/kit.ts';
import type { Book } from './book.ts';
import { lettersOf, type Target, type Way } from './columns.ts';
import { counted, listed, named, number, SIDES, TRIGGERS } from './frame.ts';
import { ID, isIn, missingIn, type FileColumn, type Takes } from './takes.ts';
import type { Reading } from './values.ts';

const EXAMPLES = 5;
const LEFT = 'left';
const LEAVE = { value: LEFT, label: 'Leave it out' };

const WAYS: { readonly [way in Way]: readonly [what: string, how: string] } = {
	dayFirst: ['two days', 'day first'],
	monthFirst: ['two days', 'month first'],
	point: ['two numbers', 'with a decimal point'],
	comma: ['two numbers', 'with a decimal comma'],
	apart: ['one tag or several', 'a comma between tags'],
	whole: ['one tag or several', 'a comma inside a tag']
};

export const shownColumns = ({ columns }: Pick<Book, 'columns'>) =>
	columns.filter(({ stands }) => stands._tag !== 'Passed' || stands.why !== undefined);

export const readText = (takes: Takes, { field }: Target, reading: Reading, cell: string) => {
	if (reading._tag !== 'Value') return cell;
	const { value } = reading;
	if (Array.isArray(value)) return listed(value.map((each) => `"${String(each)}"`));
	return field.within ? String(value) : takes.field(field.id).text({ value });
};

const unknownText = ({ at, head }: FileColumn, columns: readonly FileColumn[]) => {
	const isTwice = columns.some(
		(other) => other.at !== at && other.target && lettersOf(other.head) === lettersOf(head)
	);
	if (head.trim() === '') return 'This column has no heading. Choose a field, or leave it out.';
	return isTwice
		? `${head} stands twice in the file. Choose a field, or leave the column out.`
		: `No field is called ${head}. Choose one, or leave the column out.`;
};

const headOf = ({ at, head }: FileColumn) => head.trim() || `Column ${number(at + 1)}`;

export const hasIds = (columns: readonly FileColumn[]) =>
	columns.some(({ target, stands }) => target?.field.id === ID && stands._tag === 'Decided');

export const openText = ({ columns, takes }: Pick<Book, 'columns' | 'takes'>) => {
	const heads = (tag: FileColumn['stands']['_tag']) =>
		columns.filter(({ stands }) => stands._tag === tag).map(headOf);
	const [unknown, undecided] = [heads('Unknown'), heads('Undecided')];
	const missing = hasIds(columns) ? [] : missingIn(takes, columns).map(({ title }) => title);
	const [has, have] = ['has', 'have'];
	return listed([
		...(unknown.length > 0
			? [`${named(unknown)} ${unknown.length === 1 ? has : have} no field`]
			: []),
		...(missing.length > 0
			? [`${named(missing)} ${missing.length === 1 ? has : have} no column`]
			: []),
		...(undecided.length > 0 ? [`${named(undecided)} can be read in two ways`] : [])
	]);
};

export const foldedText = ({ columns, takes }: Pick<Book, 'columns' | 'takes'>) => {
	const shown = shownColumns({ columns });
	const isRenamed = ({ target, head }: FileColumn) =>
		target !== undefined && !target.names.some((name) => lettersOf(name) === lettersOf(head));
	const renamed = shown.flatMap((column) =>
		column.target && isIn(column) && isRenamed(column)
			? [`${headOf(column)} is ${column.target.title}`]
			: []
	);
	const read = shown.flatMap(({ asked, target, way }) => {
		const reading = asked?.readings.find((each) => each.way === way)?.reading;
		return asked && target && reading
			? [`${asked.cell} is ${readText(takes, target, reading, asked.cell)}`]
			: [];
	});
	const left = shown.filter((column) => !isIn(column)).map(headOf);
	const texts = [
		...(renamed.length > 0 ? [`${named(renamed)}.`] : []),
		...(read.length > 0 ? [`${named(read)}.`] : []),
		...(left.length > 0 ? [`${named(left)} ${left.length === 1 ? 'stays' : 'stay'} out.`] : [])
	];
	return texts.length > 0 ? texts.join(' ') : 'Every column has its field.';
};

export const goingText = (book: Pick<Book, 'columns'>) => {
	const shown = shownColumns(book);
	const going = shown.filter(isIn).length;
	if (going < shown.length)
		return `${number(going)} of ${counted(shown.length, 'column')} ${going === 1 ? 'goes' : 'go'} in`;
	return going === 1 ? 'The column goes in' : `All ${number(going)} columns go in`;
};

const HEAD = 'min-w-0 shrink-0 font-medium wrap-anywhere lg:w-56';
const FIELD = 'min-w-0 shrink-0 md:w-48';

export const columnsTable = <Msg>(
	h: Html.H<Msg>,
	{
		book,
		kit,
		phone,
		on
	}: {
		readonly book: Book;
		readonly kit: Kit;
		readonly phone: boolean;
		readonly on: {
			readonly Matched: (matched: { readonly at: number; readonly target: number | null }) => Msg;
			readonly Chose: (chosen: { readonly at: number; readonly way: Way }) => Msg;
		};
	}
): View.Content<Msg> => {
	const { columns, takes, rows, asks } = book;
	const [open, closed] = [false, true].map((isClosed) =>
		missingIn(takes, columns).flatMap((each) => (each.isClosed === isClosed ? each.title : []))
	) as [string[], string[]];
	const isOnlyNew = hasIds(columns);
	const examples = rows.slice(0, EXAMPLES);
	const items = [
		LEAVE,
		...takes.targets.map(({ title }, at) => ({ value: `${at}`, label: title }))
	];
	const shown = shownColumns(book);
	const inOrder = phone
		? [...shown.filter(({ at }) => asks.has(at)), ...shown.filter(({ at }) => !asks.has(at))]
		: shown;

	const rowOf = (column: FileColumn) => {
		const { at, target, stands, asked, way } = column;
		const isOpen = stands._tag === 'Unknown' || stands._tag === 'Undecided';
		const id = `import-column-${at}`;
		const text =
			stands._tag === 'Unknown'
				? unknownText(column, columns)
				: stands._tag === 'Undecided'
					? `${stands.cell} can be ${WAYS[stands.readings[0]?.way ?? 'point'][0]}. Choose one for the whole column.`
					: stands._tag === 'Passed'
						? stands.why
						: undefined;
		const index = takes.targets.findIndex((each) => each.field.id === target?.field.id);
		const cells = examples.map(({ cells }) => cells[at] ?? '');
		return h.li
			.key(id)
			.class(cn('border-t py-2.5', SIDES, isOpen && 'bg-warning/5'))
			.children(
				h.div.class('items-center gap-x-4 xl:flex').children(
					h.p.id(`${id}-head`).class(HEAD).children(headOf(column)),
					h.p
						.class(
							'line-clamp-(--most) min-w-0 pb-1.5 wrap-anywhere text-muted-foreground xl:hidden'
						)
						.attr('style', '--most:2')
						.children(cells.filter((cell) => cell.trim() !== '').join(', ')),
					cells.map((cell, index) =>
						h.p
							.key(`${index}`)
							.class('hidden min-w-0 flex-1 truncate xl:block')
							.attr('title', cell.length > 20 ? cell : undefined)
							.children(cell)
					),
					h.div.class(cn(FIELD, TRIGGERS)).children(
						Select(h, {
							key: id,
							props: {
								id,
								label: `Field for ${headOf(column)}`,
								placeholder: 'Choose a field',
								items,
								value: stands._tag === 'Left' ? LEFT : index < 0 ? null : `${index}`,
								invalid: false,
								describedBy: text === undefined ? undefined : `${id}-note`,
								size: 'default',
								side: 'bottom'
							},
							onEmit: {
								Picked: ({ value }) =>
									on.Matched({ at, target: value === LEFT ? null : Number(value) })
							}
						})
					)
				),
				(text !== undefined || asked) &&
					h.div
						.key('note')
						.class('flex gap-x-4 pt-2')
						.children(
							h.span.class('hidden shrink-0 lg:w-56 xl:block'),
							h.div.class('flex min-w-0 flex-1 flex-col gap-2').children(
								text !== undefined &&
									h.p
										.id(`${id}-note`)
										.class(cn('flex gap-2 text-pretty', !isOpen && 'text-muted-foreground'))
										.children(
											isOpen && Icon(h, CircleAlertIcon, 'mt-0.5 size-4 shrink-0 text-warning'),
											h.span.class('min-w-0 wrap-anywhere').children(text)
										),
								asked &&
									target &&
									RadioGroup(h, {
										key: 'ways',
										label: `How to read ${headOf(column)}`,
										class: 'flex-wrap gap-x-6 gap-y-1',
										value: way ?? null,
										items: asked.readings.map(({ way, reading }) => ({
											value: way,
											label: [
												readText(takes, target, reading, asked.cell),
												h.span.class('text-muted-foreground').children(`, ${WAYS[way][1]}`)
											]
										})),
										onPick: (picked) => on.Chose({ at, way: picked as Way })
									})
							)
						)
			);
	};

	const missingNote = (key: string, missing: readonly string[], [one, several]: [string, string]) =>
		missing.length > 0 &&
		h.p
			.key(key)
			.class(cn('flex gap-2.5 border-t bg-warning/5 py-3', SIDES))
			.children(
				Icon(h, CircleAlertIcon, 'mt-0.5 size-4 shrink-0 text-warning'),
				h.span
					.class('text-pretty')
					.children(
						h.span
							.class('font-medium')
							.children(`${named(missing)} ${missing.length === 1 ? 'has' : 'have'} no column.`),
						isOnlyNew
							? ` Only a new ${kit.noun.one} needs ${missing.length === 1 ? 'one' : 'them'}.`
							: ` Every ${kit.noun.one} needs ${missing.length === 1 ? one : several}`
					)
			);

	return h.div.key('table').children(
		missingNote('missing', open, [
			'one. Choose it for the column that holds it.',
			'them. Choose each for the column that holds it.'
		]),
		missingNote('closed', closed, [
			'one, and you may not see or change it. Ask somebody who may.',
			'them, and you may not see or change them. Ask somebody who may.'
		]),
		h.div
			.key('head')
			.class(cn('hidden h-10 items-center gap-x-4 border-t bg-muted font-medium xl:flex', SIDES))
			.attr('aria-hidden', 'true')
			.children(
				h.span.class(HEAD).children('In the file'),
				examples.map(({ line }) =>
					h.span
						.class('flex-1 truncate font-normal text-muted-foreground tabular-nums')
						.children(`Line ${number(line)}`)
				),
				h.span.class(FIELD).children('Goes to')
			),
		h.ul.key('rows').attr('aria-label', 'Columns of the file').children(inOrder.map(rowOf))
	);
};

export const leaveAllButton = <Msg>(h: Html.H<Msg>, count: number, onPress: Msg) =>
	count > 1 &&
	Button(h, { variant: 'outline', size: 'default', class: 'max-md:h-10', onPress }).children(
		`Leave out all ${number(count)}`
	);
