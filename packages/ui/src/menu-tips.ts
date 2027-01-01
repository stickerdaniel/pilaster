import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { LateTip } from '#repo/components/internal';

const DELAY = '200 millis';
const SELECTOR = '[data-tip]';

const Side = Schema.Literals(['right', 'bottom']);
const Pointed = Schema.Struct({ id: Schema.String, text: Schema.String, side: Side });
type Pointed = typeof Pointed.Type;

interface Turn {
	readonly now: Pointed | null;
	readonly next?: Pointed;
}

export const tipOn = (text: string, side: typeof Side.Type = 'right') => ({
	'data-tip': text,
	'data-tip-side': side
});

let ids = 0;

const linkOf = (target: EventTarget | null) =>
	target instanceof Element ? target.closest<HTMLElement>(SELECTOR) : null;

const pointedAt = (link: HTMLElement): Pointed => {
	link.id ||= `menu-tip-${++ids}`;
	const side = link.dataset['tipSide'] === 'bottom' ? 'bottom' : 'right';
	return { id: link.id, text: link.dataset['tip'] ?? '', side };
};

const WatchTips = Mount.makeStream('WatchTips', {}, (marker: HTMLElement) =>
	Stream.callback<Turn>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const node = marker.parentElement ?? marker;
				const listening = new AbortController();
				const { signal } = listening;
				let near: HTMLElement | null = null;
				let dismissed: HTMLElement | null = null;
				const show = (link: HTMLElement | null) => {
					if (link === near) return;
					near = link;
					Queue.offerUnsafe(queue, { now: link && pointedAt(link) });
				};
				const focused = () => {
					const link = linkOf(document.activeElement);
					const isShown = link !== dismissed && link?.matches(':focus-visible');
					return isShown && node.contains(link) ? link : null;
				};
				node.addEventListener(
					'pointerover',
					({ target, pointerType }) => {
						if (pointerType === 'touch') return;
						if (target instanceof Node && marker.contains(target)) return;
						const link = linkOf(target);
						const kept = focused();
						if (!link || link === near || link === kept) return show(link ?? kept);
						near = link;
						Queue.offerUnsafe(queue, { now: kept && pointedAt(kept), next: pointedAt(link) });
					},
					{ signal }
				);
				node.addEventListener('pointerleave', () => show(focused()), { signal });
				node.addEventListener(
					'focusin',
					() => {
						dismissed = null;
						show(focused());
					},
					{ signal }
				);
				node.addEventListener('focusout', () => show(null), { signal });
				node.addEventListener(
					'click',
					({ target }) => {
						near = dismissed = linkOf(target);
						Queue.offerUnsafe(queue, { now: null });
					},
					{ signal }
				);
				document.addEventListener(
					'keydown',
					({ key }) => {
						if (key === 'Escape') dismissed = linkOf(document.activeElement);
					},
					{ signal, capture: true }
				);
				const changed = new MutationObserver(() => {
					if (near && !near.isConnected) show(null);
				});
				changed.observe(node, { childList: true, subtree: true });
				return () => {
					listening.abort();
					changed.disconnect();
				};
			}),
			(release) => Effect.sync(release)
		)
	).pipe(
		Stream.switchMap(({ now, next }) =>
			next
				? Stream.concat(
						Stream.succeed(now),
						Stream.fromEffect(Effect.delay(Effect.succeed(next), DELAY))
					)
				: Stream.succeed(now)
		)
	)
);

const TipsMessage = UiSchema.TaggedEnum({ Pointed: { at: Schema.NullOr(Pointed) } });

export const RevealTips = Html.component({
	name: 'RevealTips',
	model: Schema.Struct({ at: Schema.NullOr(Pointed) }),
	message: TipsMessage,
	restore: false
}).make({
	init: () => ({ at: null }),
	update: { Pointed: ($, { at }) => $.evolve({ at: () => at }) },
	view: (h, { at }) =>
		h.div
			.class('contents')
			.onMount(WatchTips().pipe(Mount.map((at) => TipsMessage.Pointed({ at }))))
			.children(
				at &&
					LateTip(h, {
						key: at.id,
						props: { anchor: at.id, text: at.text, side: at.side, sideOffset: 8 },
						onEmit: { Closed: () => TipsMessage.Pointed({ at: null }) },
						fallback: () => h.el('template')
					})
			)
});
