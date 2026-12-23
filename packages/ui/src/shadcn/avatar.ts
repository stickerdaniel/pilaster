import type { Html } from 'effect/ui/html';

export const Avatar = <Msg>(h: Html.H<Msg>, options: { readonly fallback: string }) =>
	h.span
		.class(
			'relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken dark:after:mix-blend-lighten'
		)
		.attrs({ 'data-slot': 'avatar', 'aria-hidden': 'true' })
		.children(
			h.span
				.class(
					'flex size-full items-center justify-center rounded-full bg-muted text-xs text-muted-foreground'
				)
				.attr('data-slot', 'avatar-fallback')
				.children(options.fallback)
		);
