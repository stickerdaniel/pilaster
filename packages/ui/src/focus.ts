import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Renderer, Router } from 'effect/ui';

const isInPage = (element: unknown): element is HTMLElement =>
	typeof HTMLElement !== 'undefined' && element instanceof HTMLElement;

const isLost = () => {
	const active = document.activeElement;
	return active === null || active === document.body || active.closest('[inert]') !== null;
};

const isBehindDialog = (element: HTMLElement) => element.closest('[aria-hidden=true]') !== null;

const focusOn = (
	name: string,
	choose: (element: HTMLElement) => HTMLElement | null | undefined | false
) =>
	Command.make(name, { args: { ref: Renderer.Ref } }, ({ ref }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map(Option.filter(isInPage)),
			Effect.map((element) => {
				if (Option.isSome(element)) (choose(element.value) || undefined)?.focus();
			})
		)
	);

export const FocusIfLost = focusOn(
	'FocusIfLost',
	(element) => isLost() && !isBehindDialog(element) && element
);

export const FocusFirstInput = focusOn('FocusFirstInput', (element) =>
	element.querySelector<HTMLElement>('button, input, textarea')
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

const nextFrame = Effect.callback<void>((resume) => {
	requestAnimationFrame(() => resume(Effect.void));
});

export const focusHeadings = Layer.effectDiscard(
	Effect.gen(function* () {
		const router = yield* Router.Router;
		yield* router.settled.pipe(
			Stream.filter(({ quiet }) => !quiet),
			Stream.tap(() => Effect.andThen(nextFrame, nextFrame)),
			Stream.runForEach(() =>
				Effect.sync(() => {
					const heading = document.querySelector<HTMLElement>('main h1');
					if (heading && isLost() && !isBehindDialog(heading))
						heading.focus({ preventScroll: true });
				})
			),
			Effect.forkScoped
		);
	})
);
