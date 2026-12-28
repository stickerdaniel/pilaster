import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Popover } from 'effect/ui/kit';
import { Button } from '#repo/components/internal';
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
		return [
			h.p
				.class('text-pretty')
				.children(
					h.strong.class('font-medium').children(theirs.by),
					` changed it to ${theirs.text} while you typed.`
				),
			h.div
				.class('mt-2.5 flex flex-wrap gap-2')
				.children(button(h, `Use ${theirs.text}`, on.theirs), button(h, `Save ${mine}`, on.mine))
		];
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

export const NoteBox = <Msg>(h: Html.H<Msg>, note: Note<Msg>) =>
	Popover(h, {
		key: 'note',
		props: {
			open: true,
			anchor: note.anchor,
			side: note.side ?? (note.told.theirs ? 'top' : 'bottom'),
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
						.popup(
							h.div.class(
								'w-78 max-w-[calc(100vw-2rem)] rounded-md bg-popover p-3 text-sm font-normal whitespace-normal text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden'
							)
						)
						.attrs({ role: 'group', 'aria-label': 'Not saved', 'aria-modal': undefined })
						.children(h.div.id(note.id).children(noteText(h, note)))
				)
			) ?? h.el('template')
	});
