import type { Html } from 'effect/ui/html';

export const Kbd = <Msg>(h: Html.H<Msg>) =>
	h.kbd
		.class(
			'inline-flex h-5 min-w-5 items-center justify-center rounded-sm border bg-background px-1 font-sans text-xs font-medium text-muted-foreground'
		)
		.attr('data-slot', 'kbd');
