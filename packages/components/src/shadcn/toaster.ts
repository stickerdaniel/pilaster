import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { cn } from './utils.ts';
import { CircleCheckIcon, Icon } from './icon.ts';

export { ToastProvider };

export const successToast = (id: string, title: string, description?: string) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, type: 'success', ...(description && { description }) }
});

const TOAST = cn(
	'absolute right-0 bottom-0 h-(--height) w-full rounded-lg border bg-popover text-[13px] text-popover-foreground shadow-[0_4px_12px_rgba(0,0,0,0.1)] outline-hidden wrap-anywhere select-text focus-visible:ring-2 focus-visible:ring-ring',
	'z-[calc(1000-var(--toast-index))] [--gap:14px] [--height:var(--toast-frontmost-height,var(--toast-height))] data-expanded:h-(--toast-height)',
	'[transform:translateY(calc(var(--toast-index)*-1*var(--gap)))_scale(calc(1-var(--toast-index)*0.05))] data-expanded:[transform:translateY(calc(-1*var(--toast-offset-y)-var(--toast-index)*var(--gap)))]',
	'transition-[transform,opacity,height] duration-400 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:[transform:translateY(100%)] motion-safe:data-starting-style:[transform:translateY(100%)] motion-reduce:transition-none',
	'data-limited:pointer-events-none data-limited:opacity-0',
	'after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full'
);

export const Toaster = <Msg>(
	h: Html.H<Msg>,
	toaster: Component.Headless.Parts<typeof ToastProvider>
) =>
	toaster
		.viewport(
			h.div.class(
				'fixed inset-auto right-4 bottom-30 m-0 w-[calc(100vw-2rem)] overflow-visible border-0 bg-transparent p-0 outline-hidden md:right-6 md:bottom-20 md:w-89'
			)
		)
		.attr('data-slot', 'toaster')
		.children(
			toaster.toasts.map((toast) =>
				toaster
					.root({ element: h.div.class(TOAST), toast })
					.attr('data-slot', 'toast')
					.children(
						toaster
							.content({
								element: h.div.class(
									'flex h-full items-center gap-1.5 p-4 transition-opacity duration-400 data-behind:opacity-0 data-expanded:opacity-100'
								),
								toast
							})
							.children(
								Icon(h, CircleCheckIcon, 'mr-1 -ml-0.75 size-4 shrink-0'),
								h.div.children(
									toaster
										.title({ element: h.div.class('leading-normal font-medium'), toast })
										.children(toast.title),
									toast.description &&
										toaster
											.description({
												element: h.div.class('leading-normal text-muted-foreground'),
												toast
											})
											.children(toast.description)
								)
							)
					)
			)
		);
