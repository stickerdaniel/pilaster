import * as Effect from 'effect/Effect';
import { Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, Popover, PopoverContent } from '#repo/components/internal';

export const Drawn = Mount.make('Drawn', {}, () => Effect.succeed(true));

export const CalendarNote = <Msg>(
	h: Html.H<Msg>,
	{
		anchor,
		reason,
		onAgain,
		onClose
	}: {
		readonly anchor: string;
		readonly reason: string;
		readonly onAgain: NoInfer<Msg> | undefined;
		readonly onClose: NoInfer<Msg>;
	}
): View.Content<Msg> =>
	Popover(h, {
		key: `note ${anchor}`,
		props: {
			open: true,
			triggerId: anchor,
			side: 'bottom',
			align: 'start',
			sideOffset: 6,
			collisionPadding: 8,
			initialFocus: false,
			finalFocus: false
		},
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => onClose,
			Settled: () => undefined
		},
		view: (popover) =>
			PopoverContent(h, popover, {
				class: 'w-78 max-w-[calc(100vw-2rem)] gap-2.5 p-3',
				hidesWithAnchor: true
			})
				.attrs({ role: 'group', 'aria-label': 'Not moved', 'aria-modal': undefined })
				.children(
					h.p.class('text-pretty text-destructive-text').attr('role', 'alert').children(reason),
					onAgain !== undefined &&
						h.div.children(
							Button(h, {
								variant: 'outline',
								size: 'sm',
								class: 'max-md:h-10',
								onPress: onAgain
							}).children('Try again')
						)
				)
	});
