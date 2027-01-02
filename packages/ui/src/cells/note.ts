import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Popover } from 'effect/ui/kit';
import { Button, clashChoices, ClashNote, cn } from '#repo/components/internal';
import type { Told } from './cells.ts';

export interface Note<Msg> {
	readonly id: string;
	readonly anchor: string;
	readonly told: Told;
	readonly mine: string;
	readonly stored: string;
	readonly typing: boolean;
	readonly side?: 'top' | 'bottom' | undefined;
	readonly on: { readonly theirs: Msg; readonly mine: Msg; readonly form: Msg };
}

const button = <Msg>(h: Html.H<Msg>, label: string, onPress: Msg) =>
	Button(h, { variant: 'outline', size: 'sm', class: 'max-w-full min-w-0 max-md:h-10', onPress })
		.key(label)
		.children(h.span.class('min-w-0 truncate').children(label));

export const noteText = <Msg>(
	h: Html.H<Msg>,
	{
		told: { reason, elsewhere, theirs },
		mine,
		stored,
		typing,
		on
	}: Omit<Note<Msg>, 'id' | 'anchor'>
): View.Children<Msg, never> => {
	if (theirs)
		return ClashNote(h, {
			by: theirs.by,
			text: reason,
			choices: clashChoices({ theirs: theirs.text, mine }, 'Save', on)
		});
	return [
		h.p
			.class('text-pretty text-destructive-text')
			.attr('role', typing ? 'alert' : undefined)
			.children(`Not saved. ${reason}`),
		typing &&
			h.p
				.class('mt-1 text-xs text-pretty text-muted-foreground max-md:hidden')
				.children(`Change it and press Enter, or press Esc for ${stored}.`),
		elsewhere && h.div.class('mt-2.5 flex').children(button(h, 'Open form', on.form))
	];
};

const BOX =
	'max-w-[calc(100vw-2rem)] rounded-md bg-popover p-3 text-left text-sm font-normal whitespace-normal text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden';

const UNDER_CARD =
	'group-has-[[data-popup-open]]/cell:pointer-events-none group-has-[[data-popup-open]]/cell:opacity-0';

const boxed = <Msg>(
	h: Html.H<Msg>,
	{
		anchor,
		side,
		label,
		size
	}: {
		readonly anchor: string;
		readonly side: 'top' | 'bottom';
		readonly label: string;
		readonly size: string;
	},
	...content: View.Children<Msg, never>
) =>
	Popover(h, {
		key: 'note',
		props: {
			open: true,
			anchor,
			side,
			align: 'start',
			sideOffset: 6,
			initialFocus: false,
			finalFocus: false
		},
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => undefined,
			Settled: () => undefined
		},
		view: (popover) =>
			popover.portal(h.div)?.children(
				popover.positioner(h.div).children(
					popover
						.popup(h.div.class(cn(BOX, UNDER_CARD, size)))
						.attrs({ role: 'group', 'aria-label': label, 'aria-modal': undefined })
						.children(...content)
				)
			) ?? h.el('template')
	});

export const NoteBox = <Msg>(h: Html.H<Msg>, note: Note<Msg>) =>
	boxed(
		h,
		{
			anchor: note.anchor,
			side: note.side ?? (note.told.theirs ? 'top' : 'bottom'),
			label: 'Not saved',
			size: 'w-78'
		},
		h.div.id(note.id).children(noteText(h, note))
	);

export const PlainNote = <Msg>(
	h: Html.H<Msg>,
	{ anchor, text }: { readonly anchor: string; readonly text: string }
) =>
	boxed(
		h,
		{
			anchor,
			side: 'bottom',
			label: 'Not in use',
			size: 'w-max max-w-[min(19.5rem,calc(100vw-2rem))]'
		},
		h.p.children(text)
	);
