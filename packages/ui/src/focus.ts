import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Mount, Renderer, Router } from 'effect/ui';

export const isInPage = (element: unknown): element is HTMLElement =>
	typeof HTMLElement !== 'undefined' && element instanceof HTMLElement;

export const nextFrame = Effect.callback<void>((resume) => {
	requestAnimationFrame(() => resume(Effect.void));
});

export const isLost = () => {
	const active = document.activeElement;
	return (
		active === null ||
		active === document.body ||
		active.matches('[data-scroll][tabindex="-1"]') ||
		active.closest('[inert]') !== null
	);
};

const isClosing = () =>
	document.querySelector(':is([role=dialog], [role=alertdialog])[inert]') !== null;

const afterClosing = Effect.andThen(
	nextFrame,
	Effect.repeat(nextFrame, { while: () => isLost() && isClosing() })
);

export const listening = Effect.acquireRelease(
	Effect.sync(() => new AbortController()),
	(controller) => Effect.sync(() => controller.abort())
);

const isBehindDialog = (element: HTMLElement) => element.closest('[aria-hidden=true]') !== null;

let isMoving = false;

export const moveFocus = (element: HTMLElement | null | undefined, options?: FocusOptions) => {
	if (!element || isBehindDialog(element)) return;
	isMoving = true;
	element.focus(options);
	isMoving = false;
};

const watchForLeaving = Effect.map(listening, ({ signal }) => {
	if (typeof document === 'undefined') return () => false;
	let [hasActed, hasMoved] = [false, false];
	const options = { capture: true, signal };
	for (const name of ['keydown', 'pointerdown'])
		addEventListener(name, () => (hasActed = true), options);
	addEventListener('focusin', () => (hasMoved ||= !isMoving), options);
	return () => hasActed && hasMoved && !isLost();
});

export const unlessLeft = (
	ref: Renderer.Ref<unknown>,
	run: (element: HTMLElement) => void,
	first = Effect.void
) =>
	Effect.scoped(
		Effect.gen(function* () {
			const hasLeft = yield* watchForLeaving;
			const found = yield* Renderer.Refs.use((refs) => refs.lookup(ref));
			const element = Option.getOrUndefined(Option.filter(found, isInPage));
			if (!element) return;
			yield* first;
			if (!hasLeft()) run(element);
		})
	);

const doneOn = (name: string, run: (element: HTMLElement) => void, first?: Effect.Effect<void>) =>
	Command.make(name, { args: { ref: Renderer.Ref } }, ({ ref }) => unlessLeft(ref, run, first));

const focusOn = (
	name: string,
	choose: (element: HTMLElement) => HTMLElement | null | undefined | false,
	options?: FocusOptions,
	first?: Effect.Effect<void>
) => doneOn(name, (element) => moveFocus(choose(element) || undefined, options), first);

export const FocusIfLost = focusOn('FocusIfLost', (element) => isLost() && element);

export const FocusInPlaceIfLost = focusOn(
	'FocusInPlaceIfLost',
	(element) => isLost() && element,
	{ preventScroll: true },
	afterClosing
);

export const Focus = focusOn('Focus', (element) => element);

export const FocusInPlace = focusOn('FocusInPlace', (element) => element, {
	preventScroll: true
});

const firstInputIn = (element: HTMLElement) =>
	element.querySelector<HTMLElement>(
		':is(button, input, textarea, [role=textbox]):not([role=toolbar] :not(input), [hidden], [hidden] *)'
	);

export const FocusFirstInput = focusOn('FocusFirstInput', firstInputIn);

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

export const ShowWholeFocus = Mount.make('ShowWholeFocus', {}, (area: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		area.addEventListener(
			'focusin',
			({ target }) => {
				if (target instanceof Element && target.matches(':focus-visible'))
					target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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

export const focusHeading = Effect.andThen(
	afterClosing,
	Effect.sync(() => {
		const heading = document.querySelector<HTMLElement>('main h1');
		if (heading && isLost() && !isBehindDialog(heading)) heading.focus({ preventScroll: true });
	})
);

export const LATE = 'data-late';

const pageArrived = Effect.callback<void>((resume) => {
	const look = () => {
		if (!document.querySelector(`main [${LATE}]`)) resume(Effect.void);
	};
	const changes = new MutationObserver(look);
	changes.observe(document, { childList: true, subtree: true });
	look();
	return Effect.sync(() => changes.disconnect());
});

export const focusHeadings = Layer.effectDiscard(
	Effect.gen(function* () {
		const router = yield* Router.Router;
		yield* router.settled.pipe(
			Stream.filter(({ quiet }) => !quiet),
			Stream.runForEach(() =>
				Effect.all([focusHeading, pageArrived, focusHeading], { discard: true })
			),
			Effect.forkScoped
		);
	})
);
