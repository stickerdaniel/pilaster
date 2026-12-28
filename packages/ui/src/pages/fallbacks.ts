import type { Html } from 'effect/ui/html';
import { Skeleton } from '#repo/components/internal';
import type { Kit } from './kit.ts';
import { HEADING, PAGE } from './parts.ts';

export const pageFallback = <Msg>(h: Html.H<Msg>, title: string, hasFailed: boolean) =>
	h.div
		.class(PAGE)
		.children(
			h.h1.class(`${HEADING} flex min-h-9 items-center`).attr('tabindex', '-1').children(title),
			hasFailed &&
				h.p
					.class('text-muted-foreground')
					.attr('role', 'alert')
					.children('This page did not arrive. Reload it to try again.')
		);

export const recordFallback = <Msg>(h: Html.H<Msg>, { one, noun }: Kit, hasFailed: boolean) =>
	hasFailed
		? pageFallback(h, one, true)
		: h.div.class(PAGE).children(
				h.div.class('sr-only').attr('role', 'status').children(`Loading ${noun.one}...`),
				h.div.class('flex h-8 items-center').children(Skeleton(h, { class: 'h-6 w-28' })),
				h.div
					.class('flex max-w-xl flex-col gap-6')
					.attr('aria-hidden', 'true')
					.children(
						['w-3/5', 'w-2/5', 'w-4/5'].map((width) => Skeleton(h, { class: `h-4 ${width}` }))
					)
			);

export const formFallback = <Msg>(h: Html.H<Msg>, hasFailed: boolean) =>
	h.div
		.class('contents')
		.children(
			hasFailed &&
				h.p
					.class(
						'fixed right-4 bottom-4 z-50 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-lg'
					)
					.attr('role', 'alert')
					.children('The form did not arrive. Reload the page to try again.')
		);
