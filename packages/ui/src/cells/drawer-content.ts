import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	ArrowDownIcon,
	ArrowUpIcon,
	Button,
	clashChoices,
	cn,
	Icon,
	LockIcon,
	SCROLL_RING,
	ScrollStop,
	UserPenIcon,
	XIcon,
	type IconData
} from '#repo/components/internal';
import type { Kit } from '../pages/kit.ts';
import type { ReadChoices } from '#repo/fields/internal';
import { inputAt } from './filled.ts';
import type { Cell, To } from './cells.ts';

const icon = <Msg>(
	h: Html.H<Msg>,
	variant: 'outline' | 'ghost',
	label: string,
	data: IconData,
	onPress: Msg
) =>
	Button(h, { variant, size: 'icon', onPress })
		.key(label)
		.attr('aria-label', label)
		.children(Icon(h, data));

export const drawerContent = <Msg>(
	h: Html.H<Msg>,
	{
		kit,
		title,
		name,
		about,
		locked,
		stored,
		value,
		note,
		others,
		on
	}: {
		readonly kit: Kit;
		readonly title: string;
		readonly name: string;
		readonly about: string;
		readonly locked: string | null;
		readonly stored: string;
		readonly value: View.Content<Msg, ReadChoices>;
		readonly note: View.Content<Msg> | null;
		readonly others: readonly Cell[];
		readonly on: {
			readonly go: (to: To) => Msg;
			readonly next: Msg;
			readonly close: Msg;
			readonly theirs: (cell: Cell) => Msg;
			readonly mine: (cell: Cell) => Msg;
		};
	}
): View.Children<Msg, ReadChoices> => {
	const small = (label: string, onPress: Msg) =>
		Button(h, { variant: 'outline', size: 'default', class: 'max-w-full min-w-0', onPress })
			.key(label)
			.children(h.span.class('min-w-0 truncate').children(label));
	const other = (cell: Cell) => {
		const { field, draft, label, told } = cell;
		const mine = inputAt(kit, field)?.textOf(draft, label) || 'empty';
		const theirs = told?.theirs;
		const what = kit.field(field).title;
		return h.div
			.key(String(cell.turn))
			.class('flex flex-col gap-2.5 rounded-md border p-3')
			.children(
				h.div
					.class('flex gap-2')
					.children(
						Icon(h, UserPenIcon, 'mt-0.5 size-4 shrink-0 text-warning-text'),
						h.p
							.class('min-w-0 flex-1 text-pretty')
							.children(
								h.strong.class('font-medium').children(`${cell.name}: `),
								theirs
									? `${theirs.by} changed "${what}" to ${theirs.text}. You typed ${mine}.`
									: `"${what}" is not saved. ${told?.reason ?? ''}`
							)
					),
				theirs &&
					h.div.class('flex flex-wrap gap-2 pl-6').children(
						clashChoices({ theirs: theirs.text, mine }, 'Save', {
							theirs: on.theirs(cell),
							mine: on.mine(cell)
						}).map(({ label, onPress }) => small(label, onPress))
					)
			);
	};
	return [
		h.div
			.class('flex shrink-0 items-center gap-2 py-3 pr-3 pl-4')
			.children(
				h.div
					.class('min-w-0 flex-1')
					.children(
						h.h2.class('truncate text-base font-medium').children(name),
						h.p.class('truncate text-muted-foreground tabular-nums').children(about)
					),
				icon(h, 'outline', `Previous ${kit.noun.one}`, ArrowUpIcon, on.go('above')),
				icon(h, 'outline', `Next ${kit.noun.one}`, ArrowDownIcon, on.go('below')),
				icon(h, 'ghost', 'Close', XIcon, on.close)
			),
		h.div
			.class(
				cn('flex min-h-0 flex-auto flex-col gap-3 overflow-y-auto px-4 pt-1 pb-1', SCROLL_RING)
			)
			.onMount(ScrollStop({ name: title }))
			.children(
				h.div
					.class('flex items-baseline justify-between gap-3')
					.children(
						h.span.class('font-medium').children(title),
						h.span.class('truncate text-muted-foreground tabular-nums').children(`Now ${stored}`)
					),
				locked === null
					? value
					: h.div
							.class('flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-pretty')
							.children(Icon(h, LockIcon, 'size-4 shrink-0 text-muted-foreground'), locked),
				note,
				others.map(other)
			),
		h.div.class('shrink-0 p-4').children(
			Button(h, {
				variant: 'default',
				size: 'default',
				class: 'h-10 w-full',
				onPress: on.next
			}).children(locked === null ? 'Save and next' : 'Next')
		)
	];
};
