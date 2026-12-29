import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Tooltip, TooltipContent } from './shadcn/tooltip.ts';

const SELECTOR = '[data-slot=clipped-text]';

export const ClippedText = <Msg>(h: Html.H<Msg>, text: string) =>
	h.span
		.class(
			'block min-w-0 truncate rounded-sm outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
		)
		.attr('data-slot', 'clipped-text')
		.children(text);

const Reached = Schema.Struct({ id: Schema.String, text: Schema.String });
type Reached = typeof Reached.Type;

const isClipped = (cell: HTMLElement) => cell.scrollWidth > cell.clientWidth;

const WatchClippedText = Mount.makeStream('WatchClippedText', {}, (marker: HTMLElement) =>
	Stream.callback<Reached | null>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const node = marker.parentElement ?? marker;
				const listening = new AbortController();
				const { signal } = listening;
				let ids = 0;
				let shown: HTMLElement | null = null;
				let dismissed: HTMLElement | null = null;
				const show = (cell: HTMLElement | null) => {
					const next = cell && isClipped(cell) ? cell : null;
					if (next === shown) return;
					shown = next;
					if (next) next.id ||= `clipped-text-${++ids}`;
					Queue.offerUnsafe(queue, next && { id: next.id, text: next.textContent });
				};
				const reach = ({ target }: Event) => {
					const cell = target instanceof Element && target.closest<HTMLElement>(SELECTOR);
					if (cell) show(cell);
				};
				const focused = () => node.querySelector<HTMLElement>(`${SELECTOR}:focus-visible`);
				const measure = (within: readonly Element[] = [node]) => {
					const cells = within.flatMap((each) => [...each.querySelectorAll<HTMLElement>(SELECTOR)]);
					const clipped = cells.map(isClipped);
					cells.forEach((cell, index) => {
						if (clipped[index]) cell.tabIndex = 0;
						else cell.removeAttribute('tabindex');
					});
					if (shown && !shown.isConnected) show(null);
				};
				const resized = new ResizeObserver(() => measure());
				const changed = new MutationObserver((changes) =>
					measure(
						changes.every(({ target }) => target instanceof HTMLTableSectionElement)
							? changes.flatMap(({ addedNodes }) =>
									[...addedNodes].filter((node) => node instanceof HTMLElement)
								)
							: undefined
					)
				);
				resized.observe(node);
				changed.observe(node, { childList: true, characterData: true, subtree: true });
				document.fonts.addEventListener('loadingdone', () => measure(), { signal });
				node.addEventListener('pointerover', reach, { signal });
				node.addEventListener('focusin', reach, { signal });
				node.addEventListener('click', reach, { signal });
				node.addEventListener(
					'pointerout',
					() => {
						const cell = focused();
						show(cell === dismissed ? null : cell);
					},
					{ signal }
				);
				node.addEventListener(
					'keydown',
					({ key }) => {
						if (key !== 'Escape') return;
						dismissed = focused();
						shown = null;
					},
					{ signal }
				);
				node.addEventListener(
					'focusout',
					() => {
						dismissed = null;
						show(null);
					},
					{ signal }
				);
				measure();
				return () => {
					listening.abort();
					resized.disconnect();
					changed.disconnect();
				};
			}),
			(release) => Effect.sync(release)
		)
	)
);

const ClippedTextMessage = UiSchema.TaggedEnum({
	ChangedReach: { reached: Schema.NullOr(Reached) },
	RequestedClose: {}
});

export const RevealClippedText = Html.component({
	name: 'RevealClippedText',
	model: Schema.Struct({ reached: Schema.NullOr(Reached) }),
	message: ClippedTextMessage,
	restore: false
}).make({
	init: () => ({ reached: null }),
	update: {
		ChangedReach: ($, { reached }) => $.evolve({ reached: () => reached }),
		RequestedClose: ($) => $.evolve({ reached: () => null })
	},
	view: (h, { reached }) =>
		h.div
			.class('contents')
			.onMount(
				WatchClippedText().pipe(
					Mount.map((reached) => ClippedTextMessage.ChangedReach({ reached }))
				)
			)
			.children(
				reached &&
					Tooltip(h, {
						key: reached.id,
						props: { open: true, anchor: reached.id, sideOffset: 4 },
						onEmit: {
							RequestedOpen: () => undefined,
							RequestedClose: () => ClippedTextMessage.RequestedClose()
						},
						view: (tooltip) =>
							TooltipContent(h, tooltip)
								.class('[body:has([data-slot=preview-card-content])_&]:hidden')
								.attr('aria-hidden', 'true')
								.children(reached.text)
					})
			)
});
