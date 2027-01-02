import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';

export const OpenSide = Schema.NullOr(Schema.Literals(['top', 'bottom']));

const MOST_APART = 8;

const sideOf = (popup: Element, trigger: Element | null): typeof OpenSide.Type => {
	if (!trigger) return null;
	const menu = popup.getBoundingClientRect();
	const button = trigger.getBoundingClientRect();
	if (Math.abs(menu.top - button.bottom) < MOST_APART) return 'bottom';
	return Math.abs(button.top - menu.bottom) < MOST_APART ? 'top' : null;
};

const hiddenIn = ({ scrollHeight, clientHeight }: Element) => scrollHeight - clientHeight;

export const KeepSide = Mount.makeStream(
	'KeepSide',
	{ args: { trigger: Schema.String, side: OpenSide } },
	(popup: HTMLElement, first, changes) =>
		Stream.callback<typeof OpenSide.Type>((queue) =>
			Effect.gen(function* () {
				let current = first;
				let hidden = 0;
				let stoodAt: number | undefined;
				let frame = 0;
				const look = () => {
					cancelAnimationFrame(frame);
					frame = requestAnimationFrame(() => {
						const before = stoodAt;
						stoodAt = popup.getBoundingClientRect().top;
						const side = sideOf(popup, popup.ownerDocument.getElementById(current.trigger));
						if (side === null || stoodAt !== before) return look();
						hidden = hiddenIn(popup);
						Queue.offerUnsafe(queue, side);
					});
				};
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const grown = new MutationObserver(() => {
							const before = hidden;
							hidden = hiddenIn(popup);
							popup.style.marginInlineEnd = `${popup.clientWidth - popup.offsetWidth}px`;
							if (current.side === 'top') popup.scrollTop += hidden - before;
						});
						const forget = () => Queue.offerUnsafe(queue, null);
						grown.observe(popup, { childList: true, subtree: true });
						window.addEventListener('resize', forget);
						popup.style.marginInlineEnd = '';
						popup.style.transitionProperty = 'none';
						look();
						return () => {
							cancelAnimationFrame(frame);
							grown.disconnect();
							window.removeEventListener('resize', forget);
						};
					}),
					(stop) => Effect.sync(stop)
				);
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						current = next;
						if (next.side !== null) return;
						stoodAt = undefined;
						look();
					})
				);
			})
		)
);
