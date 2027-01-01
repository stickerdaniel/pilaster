import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	Button,
	CheckIcon,
	CircleAlertIcon,
	CircleDashedIcon,
	cn,
	Icon,
	LockIcon,
	PencilIcon,
	UserPenIcon
} from '#repo/components/internal';
import { labelsOf, valuesOf, type AnyRow, type Kit } from '../pages/kit.ts';
import { CHANGE, isRefused, type Cell } from './cells.ts';
import { inputAt, textIn } from './filled.ts';
import { NoteBox } from './note.ts';

const BOX =
	'relative -my-0.5 flex h-9 w-[calc(100%+0.5rem)] items-center gap-2 rounded-md pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]';
const OPENS =
	'group-hover/cell:bg-background group-hover/cell:shadow-xs group-hover/cell:inset-ring group-hover/cell:inset-ring-border group-focus-within/cell:bg-background group-focus-within/cell:shadow-xs group-focus-within/cell:inset-ring group-focus-within/cell:inset-ring-border dark:group-hover/cell:bg-input/30 dark:group-focus-within/cell:bg-input/30';
const LOCKED = 'group-hover/cell:bg-muted group-focus-within/cell:bg-muted';
const TAKEN = 'bg-background inset-ring inset-ring-warning';
const REFUSED =
	'bg-background ring-3 ring-destructive/20 inset-ring inset-ring-destructive dark:ring-destructive/40';
const UNDER_DRAWER = 'bg-background ring-3 ring-ring/50 inset-ring inset-ring-ring';
const SHOWN =
	'hidden not-pointer-coarse:group-hover/cell:inline-flex not-pointer-coarse:group-focus-within/cell:inline-flex';
const MARK = 'size-4 shrink-0';
const SIDES = {
	start: {
		box: '-ml-2 pl-2',
		open: 'group-hover/cell:pr-1 group-focus-within/cell:pr-1',
		refused: 'pr-1',
		mark: 'mr-1 ml-auto',
		far: 'ml-auto',
		lock: 'pr-2'
	},
	end: {
		box: '-mr-2 flex-row-reverse pr-2',
		open: 'group-hover/cell:pl-1 group-focus-within/cell:pl-1',
		refused: 'pl-1',
		mark: 'mr-auto ml-1',
		far: 'mr-auto',
		lock: 'pl-2'
	}
};
const LATE = 'starting:opacity-0 transition-opacity delay-400 duration-0';

export const typedOver = <Row extends AnyRow>(kit: Kit, row: Row, cell: Cell): Row => {
	const { field, draft, label, stands } = cell;
	if (stands === 'saved') return row;
	const value = draft === '' ? null : (inputAt(kit, field)?.parse(draft) ?? null);
	return {
		...row,
		record: { ...valuesOf(row.record), [field]: value },
		labels: { ...labelsOf(row), [field]: label }
	};
};

const signOf = <Msg>(h: Html.H<Msg>, cell: Cell, side: string) => {
	const { stands, late } = cell;
	if (stands === 'taken') return Icon(h, UserPenIcon, cn(MARK, side, 'text-warning-text'));
	if (stands === 'refused')
		return Icon(h, CircleAlertIcon, cn(MARK, side, 'text-destructive-text'));
	if (stands === 'saved') return Icon(h, CheckIcon, 'size-3.5 shrink-0 text-success-text');
	return Icon(h, CircleDashedIcon, cn('size-3.5 shrink-0 text-muted-foreground', !late && LATE));
};

export const closedCell = <Msg>(
	h: Html.H<Msg>,
	{
		kit,
		stored,
		name,
		field,
		cell,
		lock,
		box,
		isUnder,
		tells,
		content,
		on
	}: {
		readonly kit: Kit;
		readonly stored: AnyRow;
		readonly name: string;
		readonly field: string;
		readonly cell: Cell | undefined;
		readonly lock: string | null;
		readonly box: string;
		readonly isUnder: boolean;
		readonly tells: 'top' | 'bottom' | null;
		readonly content: View.Content<Msg>;
		readonly on: {
			readonly opens: Msg;
			readonly theirs: (cell: Cell) => Msg;
			readonly mine: (cell: Cell) => Msg;
			readonly form: Msg;
		};
	}
) => {
	const refused = cell && isRefused(cell) ? cell : undefined;
	const side = SIDES[kit.field(field).align ?? 'start'];
	return h.div
		.id(box)
		.class(
			cn(
				BOX,
				side.box,
				lock === null ? [OPENS, side.open] : LOCKED,
				refused && [side.refused, refused.told?.theirs ? TAKEN : REFUSED],
				isUnder && UNDER_DRAWER
			)
		)
		.children(
			h.div.class(cn('min-w-0', !cell && 'flex-1')).children(content),
			cell && signOf(h, cell, side.mark).key(cell.stands),
			lock === null
				? Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class: cn('size-7 rounded-sm bg-muted [&_svg]:size-3.5', !refused && side.far, SHOWN),
						onPress: on.opens
					})
						.attrs({
							[CHANGE]: '',
							tabindex: '-1',
							'aria-label': `Change "${kit.field(field).title}" of ${name}`
						})
						.children(Icon(h, PencilIcon))
				: h.span
						.class(cn(side.far, side.lock, SHOWN))
						.children(Icon(h, LockIcon, 'size-3.5 text-muted-foreground')),
			refused?.told &&
				tells &&
				NoteBox(h, {
					id: `${box}-note`,
					anchor: box,
					told: refused.told,
					mine: inputAt(kit, field)?.textOf(refused.draft, refused.label) || 'empty',
					stored: textIn(kit, stored, field),
					typing: false,
					side: tells,
					on: { theirs: on.theirs(refused), mine: on.mine(refused), form: on.form }
				})
		);
};
