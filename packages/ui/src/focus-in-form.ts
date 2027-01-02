import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, Component, Mount, Renderer } from 'effect/ui';
import { doneOn, focusOn, isInPage, listening, moveFocus, nextFrame, unlessLeft } from './focus.ts';

export const FocusInPlace = focusOn('FocusInPlace', (element) => element, {
	preventScroll: true
});

const firstInputIn = (element: HTMLElement) =>
	element.querySelector<HTMLElement>(
		':is(button, input, textarea, [role=textbox]):not([role=toolbar] :not(input), [hidden], [hidden] *)'
	);

export const FocusFirstInput = focusOn('FocusFirstInput', firstInputIn);

export const FocusFirstInputInPlace = focusOn('FocusFirstInputInPlace', firstInputIn, {
	preventScroll: true
});

const clashIn = (element: HTMLElement) => {
	const first = element.querySelector<HTMLElement>(
		':is([aria-invalid="true"], [data-clash]):not([hidden] *)'
	);
	if (!first?.matches('[data-clash]')) return null;
	const field = first.closest<HTMLElement>('[data-slot=field]');
	return first.matches('input') || !field ? first : firstInputIn(field);
};

export const FocusFirstClash = doneOn('FocusFirstClash', (element) => {
	const input = clashIn(element);
	moveFocus(input);
	if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) input.select();
});

const PLACE = 'place';
const hashOf = (place: string) => `#${encodeURIComponent(place)}`;

export const placeOf = (element: HTMLElement) => element.dataset[PLACE] ?? '';
export const placesIn = (element: HTMLElement) => [
	...element.querySelectorAll<HTMLElement>(`[data-${PLACE}]`)
];
export const scrollerOf = (element: HTMLElement) =>
	element.closest<HTMLElement>('[data-shape=page], [data-scroll=content]');

const boxIn = (scroller: HTMLElement, slot: 'bar' | 'footer') =>
	scroller.querySelector(`[data-slot=${slot}]:not(:empty)`)?.getBoundingClientRect();

export const lineIn = (scroller: HTMLElement) =>
	boxIn(scroller, 'bar')?.bottom ?? scroller.getBoundingClientRect().top;

const placeAt = (element: HTMLElement, wanted: string) => {
	const scroller = scrollerOf(element);
	const place = scroller && placesIn(scroller).find((each) => hashOf(placeOf(each)) === wanted);
	return place ? { scroller, place, target: firstInputIn(place) ?? place } : undefined;
};

const show = ({ scroller, place }: NonNullable<ReturnType<typeof placeAt>>) => {
	place.scrollIntoView();
	if (scroller.dataset['shape'])
		scroller.scrollBy({ top: place.getBoundingClientRect().top - lineIn(scroller) });
};

const goTo = (element: HTMLElement, wanted: string) => {
	const found = placeAt(element, wanted);
	if (!found) return undefined;
	show(found);
	found.target.focus({ preventScroll: true });
	return found;
};

export const GoTo = Command.make(
	'GoTo',
	{ args: { ref: Renderer.Ref, place: Schema.String } },
	({ ref, place }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map(Option.filter(isInPage)),
			Effect.map((element) => {
				if (Option.isNone(element)) return;
				history.replaceState(history.state, '', hashOf(place));
				goTo(element.value, hashOf(place));
			})
		)
);

export const ArriveAtPlace = Mount.make(
	'ArriveAtPlace',
	{ args: { first: Schema.optionalKey(Schema.String) } },
	(element: HTMLElement, { first }) =>
		Effect.gen(function* () {
			const { signal } = yield* listening;
			const arrived = goTo(element, location.hash);
			if (!arrived && first !== undefined) document.getElementById(first)?.focus();
			addEventListener('hashchange', () => goTo(element, location.hash), { signal });
			yield* nextFrame;
			if (arrived && document.activeElement === arrived.target) show(arrived);
			return Component.noop;
		})
);

export const WatchBarHeight = Mount.make('WatchBarHeight', {}, (bar: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const measured = new ResizeObserver(() =>
					scrollerOf(bar)?.style.setProperty('--bar-height', `${bar.offsetHeight}px`)
				);
				measured.observe(bar);
				return measured;
			}),
			(measured) => Effect.sync(() => measured.disconnect())
		),
		Component.noop
	)
);

const SEEN = 40;

const glideOf = (element: Element) => {
	const row = element.closest('[data-sortable-item]');
	return row ? new DOMMatrixReadOnly(getComputedStyle(row).transform).m42 : 0;
};

const showFocused = (element: HTMLElement) => {
	const [scroller, { activeElement }] = [scrollerOf(element), document];
	if (!scroller || !activeElement?.closest(`[data-${PLACE}]`)) return;
	const { top: drawn, height } = activeElement.getBoundingClientRect();
	const top = drawn - glideOf(activeElement);
	const first = lineIn(scroller);
	const last = boxIn(scroller, 'footer')?.top ?? scroller.getBoundingClientRect().bottom;
	const seen = Math.min(top + height, last) - Math.max(top, first);
	if (seen < Math.min(height, SEEN) - 1)
		scroller.scrollBy({ top: top - first - Math.max(0, (last - first - height) / 2) });
};

export const ShowFocused = doneOn('ShowFocused', showFocused);

export const KeepFocusInSight = Mount.make('KeepFocusInSight', {}, (element: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		let pressed: EventTarget | null = null;
		element.addEventListener('pointerdown', ({ target }) => (pressed = target), { signal });
		element.addEventListener(
			'focusin',
			({ target }) => {
				const isPressed =
					target instanceof Node && pressed instanceof Node && target.contains(pressed);
				pressed = null;
				if (!isPressed) requestAnimationFrame(() => showFocused(element));
			},
			{ signal }
		);
		return Component.noop;
	})
);

export const FocusInput = Command.make(
	'FocusInput',
	{ args: { ref: Renderer.Ref, id: Schema.String } },
	({ ref, id }) =>
		unlessLeft(ref, (element) =>
			moveFocus(element.querySelector<HTMLElement>(`#${CSS.escape(id)}`))
		)
);
