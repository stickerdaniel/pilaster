import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Dialog } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { cn } from './utils.ts';
import { sheetContent, sheetOverlay } from './vega/sheet.ts';

export { Dialog as Sheet };

export type SheetParts = Component.Headless.Parts<typeof Dialog>;

export const SheetContent = <Msg, R = never>(
	h: Html.H<Msg>,
	sheet: SheetParts,
	options: {
		readonly side: 'left' | 'right';
		readonly class?: string;
		readonly children?: () => View.Children<Msg, R>;
	}
) =>
	sheet
		.popup(h.div.class(cn(sheetContent, options.class)))
		.attrs({ 'data-slot': 'sheet-content', 'data-side': options.side })
		.forward((popup) => {
			return PopupPortal(h, sheet, () => [
				sheet.backdrop(h.div.class(sheetOverlay))?.attr('data-slot', 'sheet-overlay'),
				options.children ? popup.children(options.children()) : popup
			]);
		});
