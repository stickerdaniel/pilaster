import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { AlertDialog, Dialog } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { RAISED, VEIL } from './over-page.ts';
import { cn } from './utils.ts';

export { AlertDialog, Dialog };

export type DialogParts = Component.Headless.Parts<typeof Dialog>;

const BOX =
	'z-50 flex flex-col text-sm outline-hidden select-text duration-200 ease-(--motion-ease-out)';

const SHAPES = {
	dialog:
		'fixed top-1/2 left-1/2 w-full max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] -translate-1/2 overflow-hidden rounded-xl ring-1 ring-foreground/10 transition-[opacity,scale] duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-95 motion-safe:data-starting-style:scale-95 sm:max-w-[425px]',
	panel:
		'fixed inset-y-0 right-0 w-full max-w-lg border-l shadow-lg transition-[opacity,translate] data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:translate-x-10 motion-safe:data-starting-style:translate-x-10',
	docked:
		'absolute top-16 right-0 bottom-0 w-[calc(20rem+var(--scrollbar-w))] border-l transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0 2xl:w-[calc(22rem+var(--scrollbar-w))]',
	page: 'absolute inset-x-0 top-16 bottom-0 overflow-y-scroll overscroll-contain'
};
type Shape = keyof typeof SHAPES;

const IN_PLACE: readonly Shape[] = ['docked', 'page'];
export const isInPlace = (shape: Shape) => IN_PLACE.includes(shape);

export const DialogContent = <Msg>(
	h: Html.H<Msg>,
	dialog: DialogParts,
	options: { readonly shape: Shape; readonly class?: string }
) =>
	dialog
		.popup(
			h.div.class(
				cn(
					BOX,
					isInPlace(options.shape) ? 'bg-background text-foreground' : RAISED,
					SHAPES[options.shape],
					options.class
				)
			)
		)
		.attrs({ 'data-slot': 'dialog-content', 'data-shape': options.shape })
		.forward((popup) => {
			return PopupPortal(h, dialog, () => [
				!isInPlace(options.shape) &&
					dialog.backdrop(
						h.div.class(
							cn(
								'fixed inset-0 z-50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0',
								VEIL
							)
						)
					),
				popup
			]);
		});
