import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';

const STOPS =
	'a[href], button, input, select, textarea, summary, iframe, [contenteditable], [tabindex]';

export const SCROLL_RING =
	'outline-hidden [&[role=region]:focus-visible]:ring-3 [&[role=region]:focus-visible]:ring-ring/50 [&[role=region]:focus-visible]:ring-inset';

const isStop = (element: HTMLElement) =>
	element.tabIndex >= 0 &&
	!element.matches(':disabled') &&
	element.checkVisibility({ visibilityProperty: true });

const isLarger = (box: HTMLElement) =>
	box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth;

const mark = (box: HTMLElement, name: string) => {
	const isAlone = isLarger(box) && ![...box.querySelectorAll<HTMLElement>(STOPS)].some(isStop);
	const marks = {
		tabindex: isAlone ? '0' : '-1',
		role: isAlone ? 'region' : null,
		'aria-label': isAlone ? name : null
	};
	for (const [attribute, value] of Object.entries(marks))
		if (value === null) box.removeAttribute(attribute);
		else if (box.getAttribute(attribute) !== value) box.setAttribute(attribute, value);
};

export const ScrollStop = Mount.makeStream(
	'ScrollStop',
	{ args: { name: Schema.String } },
	(box: HTMLElement, first, changes) =>
		Stream.callback<never>(() =>
			Effect.gen(function* () {
				let { name } = first;
				let frame = 0;
				const look = () => {
					cancelAnimationFrame(frame);
					frame = requestAnimationFrame(() => mark(box, name));
				};
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const resized = new ResizeObserver(look);
						const measure = () => {
							resized.disconnect();
							for (const part of [box, ...box.children]) resized.observe(part);
						};
						const changed = new MutationObserver(measure);
						changed.observe(box, {
							subtree: true,
							childList: true,
							characterData: true,
							attributeFilter: ['tabindex', 'disabled', 'hidden', 'href']
						});
						measure();
						return () => {
							cancelAnimationFrame(frame);
							resized.disconnect();
							changed.disconnect();
						};
					}),
					(stop) => Effect.sync(stop)
				);
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						name = next.name;
						look();
					})
				);
			})
		)
);
