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
	return active === null || active === document.body || active.closest('[inert]') !== null;
};

const isClosing = () =>
	document.querySelector(':is([role=dialog], [role=alertdialog])[inert]') !== null;

const afterClosing = Effect.andThen(
	nextFrame,
	Effect.repeat(nextFrame, { while: () => isLost() && isClosing() })
);

const doneOn = (name: string, run: (element: HTMLElement) => void, first = Effect.void) =>
	Command.make(name, { args: { ref: Renderer.Ref } }, ({ ref }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map(Option.filter(isInPage)),
			Effect.tap((element) => (Option.isSome(element) ? first : Effect.void)),
			Effect.map((element) => {
				if (Option.isSome(element)) run(element.value);
			})
		)
	);

const focusOn = (
	name: string,
	choose: (element: HTMLElement) => HTMLElement | null | undefined | false,
	options?: FocusOptions,
	first?: Effect.Effect<void>
) => doneOn(name, (element) => (choose(element) || undefined)?.focus(options), first);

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

export const FocusOnceFree = Command.make(
	'FocusOnceFree',
	{ args: { ref: Renderer.Ref } },
	({ ref }) =>
		Effect.gen(function* () {
			const element = Option.getOrUndefined(yield* Renderer.Refs.use((refs) => refs.lookup(ref)));
			if (!isInPage(element)) return;
			yield* Effect.repeat(nextFrame, { while: () => element.closest('[inert]') !== null });
			element.focus({ preventScroll: true });
		})
);

const firstInputIn = (element: HTMLElement) =>
	element.querySelector<HTMLElement>(
		':is(button, input, textarea, [role=textbox]):not([role=toolbar] :not(input), [hidden], [hidden] *)'
	);

export const FocusFirstInput = focusOn('FocusFirstInput', firstInputIn);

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

export const listening = Effect.acquireRelease(
	Effect.sync(() => new AbortController()),
	(controller) => Effect.sync(() => controller.abort())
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

const showFocused = (element: HTMLElement) => {
	const [scroller, { activeElement }] = [scrollerOf(element), document];
	if (!scroller || !activeElement?.closest(`[data-${PLACE}]`)) return;
	const { top, bottom, height } = activeElement.getBoundingClientRect();
	const first = lineIn(scroller);
	const last = boxIn(scroller, 'footer')?.top ?? scroller.getBoundingClientRect().bottom;
	const seen = Math.min(bottom, last) - Math.max(top, first);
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
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map(Option.filter(isInPage)),
			Effect.map((element) => {
				if (Option.isSome(element))
					element.value.querySelector<HTMLElement>(`#${CSS.escape(id)}`)?.focus();
			})
		)
);

export const focusHeading = Effect.andThen(
	afterClosing,
	Effect.sync(() => {
		if (isLost()) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
	})
);

export const focusHeadings = Layer.effectDiscard(
	Effect.gen(function* () {
		const router = yield* Router.Router;
		yield* router.settled.pipe(
			Stream.filter(({ quiet }) => !quiet),
			Stream.runForEach(() => focusHeading),
			Effect.forkScoped
		);
	})
);
