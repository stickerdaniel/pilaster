import * as Effect from 'effect/Effect';
import { Mount } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Skeleton } from '#repo/components/internal';
import { LATE } from '../focus.ts';
import type { Kit } from './kit.ts';
import { HEADING, PAGE } from './parts.ts';

const Stands = Mount.make('FallbackStands', {}, () => Effect.void);

const notArrived = <Msg>(h: Html.H<Msg>, what: string) =>
	h.p
		.attr('role', 'alert')
		.children(
			`${what} did not arrive. `,
			h.a
				.class(
					'rounded-sm font-medium text-foreground underline underline-offset-4 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
				)
				.attrs({ href: '', rel: 'external' })
				.children('Load it again')
		);

export const popupFallback = <Msg>(h: Html.H<Msg>, what: string, hasFailed: boolean) =>
	hasFailed
		? h.p
				.class('text-sm')
				.attr('role', 'alert')
				.children(`${what} did not arrive. Reload the page to try again.`)
		: h.el('template');

export const pageNotArrived = <Msg>(h: Html.H<Msg>) =>
	notArrived(h, 'This page').class('text-muted-foreground');

export const pageFallback = <Msg>(h: Html.H<Msg>, title: string, hasFailed: boolean) =>
	h.div.class(PAGE).children(
		h.h1
			.class(`${HEADING} flex min-h-9 items-center`)
			.attrs({ tabindex: '-1', [LATE]: hasFailed ? undefined : '' })
			.children(title),
		hasFailed && pageNotArrived(h)
	);

export const recordFallback = <Msg>(
	h: Html.H<Msg>,
	{ one, noun }: Kit,
	hasFailed: boolean,
	told: (stands: { readonly isLost: boolean }) => Msg
) => {
	const stands = Stands().pipe(Mount.map(() => told({ isLost: hasFailed })));
	return hasFailed
		? pageFallback(h, one, true).key('lost').onMount(stands)
		: h.div
				.key('late')
				.class(PAGE)
				.onMount(stands)
				.children(
					h.div
						.class('sr-only')
						.attrs({ role: 'status', [LATE]: '' })
						.children(`Loading ${noun.one}...`),
					h.div.class('flex h-8 items-center').children(Skeleton(h, { class: 'h-6 w-28' })),
					h.div
						.class('flex max-w-xl flex-col gap-6')
						.attr('aria-hidden', 'true')
						.children(
							['w-3/5', 'w-2/5', 'w-4/5'].map((width) => Skeleton(h, { class: `h-4 ${width}` }))
						)
				);
};

export const searchFallback = <Msg>(h: Html.H<Msg>, text: string, lost: string | null) =>
	h.div
		.class(
			'fixed top-3 left-1/2 z-50 flex min-h-13 w-[calc(100%-1.5rem)] max-w-160 -translate-x-1/2 items-center rounded-xl bg-popover px-5 text-base text-popover-foreground shadow-lg ring-1 ring-foreground/10 md:top-22'
		)
		.attr('role', 'status')
		.children(lost === null ? text || 'Opening the search...' : notArrived(h, lost));

export const formFallback = <Msg>(h: Html.H<Msg>, hasFailed: boolean) =>
	h.div
		.class('contents')
		.children(
			hasFailed &&
				notArrived(h, 'The form').class(
					'fixed right-4 bottom-4 z-50 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-lg'
				)
		);
