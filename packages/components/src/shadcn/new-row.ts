import type { Html } from 'effect/ui/html';
import { ROW } from '../list-classes.ts';
import { NEW, type ComboboxParts } from './combobox.ts';
import { Icon, PlusIcon } from './icon.ts';

export const newRow = (adds: string, term: string, isSettled: boolean) => {
	const label = term ? `${adds} “${term}”` : adds;
	return {
		value: NEW,
		label,
		disabled: !isSettled,
		draw: <Msg>(h: Html.H<Msg>, combobox: ComboboxParts) =>
			h.div
				.key(NEW)
				.class('sticky -bottom-1 -mx-1 -mb-1 mt-1 border-t bg-popover p-1')
				.children(
					combobox
						.item({ element: h.div.class(ROW), value: NEW })
						.attr('data-slot', 'combobox-item')
						.children(Icon(h, PlusIcon, 'size-4'), h.span.class('min-w-0 truncate').children(label))
				)
	};
};
