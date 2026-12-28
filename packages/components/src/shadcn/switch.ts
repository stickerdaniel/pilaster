import type { Html } from 'effect/ui/html';
import { Switch as SwitchPrimitive } from 'effect/ui/kit';

export const Switch = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly id: string;
		readonly checked: boolean;
		readonly describedBy?: string;
		readonly onToggle: (event: { readonly checked: boolean }) => NoInfer<Msg>;
	}
) =>
	SwitchPrimitive(h, {
		props: { checked: options.checked },
		onToggle: options.onToggle,
		view: (parts) =>
			parts
				.root(
					h.button.class(
						'relative inline-flex h-[18.4px] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs outline-hidden transition-control-colors after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-unchecked:bg-input dark:data-unchecked:bg-input/80'
					)
				)
				.id(options.id)
				.attrs({ 'data-slot': 'switch', 'aria-describedby': options.describedBy })
				.children(
					parts
						.thumb(
							h.span.class(
								'pointer-events-none block size-4 rounded-full bg-background data-checked:translate-x-[calc(100%-2px)] data-unchecked:translate-x-0 dark:data-checked:bg-primary-foreground dark:data-unchecked:bg-foreground'
							)
						)
						.attr('data-slot', 'switch-thumb')
				)
	});
