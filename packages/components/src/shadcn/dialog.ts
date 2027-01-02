import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { AlertDialog, Dialog } from 'effect/ui/kit';
import { PopupPortal } from '../popup-portal.ts';
import { cn } from './utils.ts';
import { dialogContent, dialogOverlay } from './vega/dialog.ts';

export { AlertDialog, Dialog };

export type DialogParts = Component.Headless.Parts<typeof Dialog>;

export const DialogContent = <Msg>(
	h: Html.H<Msg>,
	dialog: DialogParts,
	options: { readonly class?: string } = {}
) =>
	dialog
		.popup(h.div.class(cn(dialogContent, options.class)))
		.attr('data-slot', 'dialog-content')
		.forward((popup) => {
			return PopupPortal(h, dialog, () => [
				dialog.backdrop(h.div.class(dialogOverlay))?.attr('data-slot', 'dialog-overlay'),
				popup
			]);
		});
