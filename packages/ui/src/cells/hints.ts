import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Tooltip, TooltipContent } from '#repo/components/internal';
import { CELL, CellSpot, CHANGE, keyOf } from './cells.ts';
import { spotOf } from './watch-cells.ts';

const Hint = Schema.Struct({
	id: Schema.String,
	text: Schema.String,
	press: Schema.String,
	spot: CellSpot
});
type Hint = typeof Hint.Type;

let ids = 0;

const hintAt = (cell: HTMLElement | null, pointed: Element | null): Hint | null => {
	const text = cell?.dataset['hint'];
	if (!cell || text === undefined) return null;
	const button = cell.querySelector<HTMLElement>(`[${CHANGE}]`);
	const isWhole = cell.dataset['press'] === undefined;
	if (pointed && button && !isWhole && !button.contains(pointed)) return null;
	const anchor = (isWhole ? null : button) ?? cell;
	anchor.id ||= `cell-hint-${++ids}`;
	return { id: anchor.id, text, press: cell.dataset['press'] ?? '', spot: spotOf(cell) };
};

const cellOf = (target: EventTarget | null) =>
	target instanceof Element ? target.closest<HTMLElement>(`[${CELL}]`) : null;

const WatchHints = Mount.makeStream('WatchHints', {}, (marker: HTMLElement) =>
	Stream.callback<Hint | null>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const node = marker.parentElement ?? marker;
				const listening = new AbortController();
				const { signal } = listening;
				let shown: Hint | null = null;
				const show = (hint: Hint | null) => {
					if (hint?.id === shown?.id && hint?.text === shown?.text) return;
					shown = hint;
					Queue.offerUnsafe(queue, hint);
				};
				const focused = () => {
					const active = document.activeElement;
					const cell = active?.matches(':focus-visible') ? cellOf(active) : null;
					return cell && node.contains(cell) && !cell.querySelector('input')
						? hintAt(cell, null)
						: null;
				};
				node.addEventListener(
					'pointerover',
					({ target, pointerType }) => {
						if (pointerType === 'touch') return;
						const pointed = target instanceof Element ? target : null;
						show(hintAt(cellOf(target), pointed) ?? focused());
					},
					{ signal }
				);
				node.addEventListener('pointerleave', () => show(focused()), { signal });
				node.addEventListener('focusin', () => show(focused()), { signal });
				node.addEventListener('focusout', () => show(null), { signal });
				node.addEventListener('keydown', ({ key }) => key === 'Escape' && show(null), { signal });
				show(focused());
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	)
);

const HintsMessage = UiSchema.TaggedEnum({ Pointed: { hint: Schema.NullOr(Hint) } });

export const CellHints = Html.component({
	name: 'CellHints',
	props: Schema.Struct({ told: Schema.NullOr(CellSpot) }),
	model: Schema.Struct({ hint: Schema.NullOr(Hint) }),
	message: HintsMessage,
	restore: false
}).make({
	init: () => ({ hint: null }),
	update: { Pointed: ($, { hint }) => $.evolve({ hint: () => hint }) },
	view: (h, { hint }) =>
		h.div
			.class('contents')
			.onMount(WatchHints().pipe(Mount.map((hint) => HintsMessage.Pointed({ hint }))))
			.children(
				hint &&
					(h.props.told === null || keyOf(h.props.told) !== keyOf(hint.spot)) &&
					Tooltip(h, {
						key: hint.id,
						props: { open: true, anchor: hint.id, side: 'bottom', sideOffset: 8 },
						onEmit: {
							RequestedOpen: () => undefined,
							RequestedClose: () => HintsMessage.Pointed({ hint: null })
						},
						view: (tooltip) =>
							TooltipContent(h, tooltip)
								.attr('aria-hidden', 'true')
								.children(
									hint.text,
									hint.press !== '' &&
										h.kbd
											.class(
												'ml-2 -mr-1.5 rounded-md bg-background/20 px-1.5 py-0.5 font-sans font-medium'
											)
											.children(hint.press)
								)
					})
			)
});
