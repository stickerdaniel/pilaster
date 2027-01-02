import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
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

export const doneOn = (
	name: string,
	run: (element: HTMLElement) => void,
	first?: Effect.Effect<void>
) => Command.make(name, { args: { ref: Renderer.Ref } }, ({ ref }) => unlessLeft(ref, run, first));

export const focusOn = (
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
