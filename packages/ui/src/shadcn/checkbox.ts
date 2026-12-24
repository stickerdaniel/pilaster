import type { Html } from 'effect/ui/html';
import { Checkbox as CheckboxPrimitive } from 'effect/ui/kit';
import { CheckIcon, Icon } from './icon.ts';

export const Checkbox = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly checked: boolean;
		readonly readonly: boolean;
		readonly onToggle: (event: { readonly checked: boolean }) => NoInfer<Msg>;
	}
) =>
	CheckboxPrimitive(h, {
		key: options.label,
		props: { checked: options.checked, readOnly: options.readonly },
		onEmit: { Toggled: options.onToggle },
		view: (checkbox) =>
			h.label.class('flex min-h-9 w-fit items-center gap-2 text-sm font-medium').children(
				checkbox
					.root(
						h.button.class(
							'relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-background shadow-xs outline-hidden transition-control-colors after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-readonly:opacity-50 dark:bg-input/30 dark:data-checked:bg-primary'
						)
					)
					.attr('data-slot', 'checkbox')
					.children(
						checkbox
							.indicator(h.span.class('grid place-content-center data-unchecked:hidden'))
							.children(Icon(h, CheckIcon, 'size-3.5'))
					),
				options.label
			)
	});
