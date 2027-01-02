import type { Html } from 'effect/ui/html';
import { PopupPortal } from './popup-portal.ts';
import { DialogContent, type DialogParts } from './shadcn/dialog.ts';
import { SheetContent } from './shadcn/sheet.ts';
import { cn } from './shadcn/utils.ts';

const RAISED = 'select-text [--background:var(--popover)]';
const DOCKED =
	'absolute top-16 right-0 bottom-0 flex w-[calc(20rem+var(--scrollbar-w))] flex-col border-l bg-background text-sm text-foreground outline-hidden transition-opacity duration-200 ease-(--motion-ease-out) select-text data-ending-style:opacity-0 data-starting-style:opacity-0 2xl:w-[calc(22rem+var(--scrollbar-w))]';
const PAGE =
	'absolute inset-x-0 top-16 bottom-0 z-50 flex flex-col overflow-y-scroll overscroll-contain bg-background text-sm text-foreground outline-hidden select-text';

const IN_PLACE = { docked: `z-50 ${DOCKED}`, page: PAGE };
type Shape = 'dialog' | 'panel' | keyof typeof IN_PLACE;

export const isInPlace = (shape: Shape): shape is keyof typeof IN_PLACE => shape in IN_PLACE;

const boxOf = <Msg>(h: Html.H<Msg>, dialog: DialogParts, shape: Shape, extra?: string) => {
	if (isInPlace(shape))
		return dialog
			.popup(h.div.class(cn(IN_PLACE[shape], extra)))
			.forward((popup) => PopupPortal(h, dialog, () => [popup]));
	if (shape === 'panel')
		return SheetContent(h, dialog, {
			side: 'right',
			class: cn(
				RAISED,
				'gap-0 outline-hidden data-[side=right]:w-full data-[side=right]:sm:max-w-lg',
				extra
			)
		});
	return DialogContent(h, dialog, {
		class: cn(RAISED, 'flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0', extra)
	});
};

export const SurfaceContent = <Msg>(
	h: Html.H<Msg>,
	dialog: DialogParts,
	options: { readonly shape: Shape; readonly class?: string }
) =>
	boxOf(h, dialog, options.shape, options.class).attrs({
		'data-slot': 'dialog-content',
		'data-shape': options.shape
	});
