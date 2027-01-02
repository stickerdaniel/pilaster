import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Dialog } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { VEIL } from './over-page.ts';
import { cn } from './utils.ts';

export { Dialog as Sheet };

export type SheetParts = Component.Headless.Parts<typeof Dialog>;

export const SheetContent = <Msg, R = never>(
	h: Html.H<Msg>,
	sheet: SheetParts,
	options: { readonly class: string; readonly children: () => View.Children<Msg, R> }
) =>
	sheet
		.popup(
			h.div.class(
				cn(
					'fixed inset-y-0 left-0 z-50 flex h-full flex-col border-r bg-clip-padding text-sm shadow-lg outline-hidden transition duration-200 ease-in-out data-ending-style:opacity-0 motion-safe:data-ending-style:-translate-x-10 data-starting-style:opacity-0 motion-safe:data-starting-style:-translate-x-10',
					options.class
				)
			)
		)
		.attr('data-slot', 'sheet-content')
		.forward((popup) => {
			return PopupPortal(h, sheet, () => [
				sheet
					.backdrop(
						h.div.class(
							cn(
								'fixed inset-0 z-50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0',
								VEIL
							)
						)
					)
					?.attr('data-slot', 'sheet-overlay'),
				popup.children(options.children())
			]);
		});
