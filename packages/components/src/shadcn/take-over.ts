import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, Component, Mount, Renderer } from 'effect/ui';
import { isLetter, Kept } from './waiting.ts';

const nextFrame = Effect.callback<void>((resume) => {
	requestAnimationFrame(() => resume(Effect.void));
});

const press = (target: Element, key: string) => {
	if (key === 'Enter' && target instanceof HTMLAnchorElement) return target.click();
	for (const type of ['keydown', 'keyup'])
		target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
};

const typeInto = (input: HTMLInputElement, text: string) => {
	input.value += text;
	input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
};

const point = (control: Element, by: string) => {
	const isDown = control instanceof HTMLInputElement || by === 'mouse' || by === 'pen';
	const init = { bubbles: true, cancelable: true, pointerType: by, detail: by === '' ? 0 : 1 };
	for (const type of isDown ? ['mousedown', 'mouseup'] : ['click'])
		control.dispatchEvent(new PointerEvent(type, init));
};

const controlIn = (box: Element, id: string) =>
	box.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);

export const PressAgain = Command.make(
	'PressAgain',
	{ args: { ref: Renderer.Ref, id: Schema.String, by: Schema.String } },
	({ ref, id, by }) =>
		Renderer.Refs.use((refs) => refs.lookup(ref)).pipe(
			Effect.map((found) => {
				const box = Option.getOrUndefined(found);
				if (typeof Element === 'undefined' || !(box instanceof Element)) return false;
				const control = controlIn(box, id);
				if (!control) return false;
				if (by.startsWith('Arrow')) press(control, by);
				else point(control, by);
				return true;
			})
		)
);

const isForMenu = ({ key, isTrusted, isComposing, altKey, ctrlKey, metaKey }: KeyboardEvent) =>
	isTrusted &&
	!isComposing &&
	!(altKey || ctrlKey || metaKey) &&
	(isLetter(key) || ['Enter', 'ArrowDown', 'ArrowUp'].includes(key));

const keysFor = (box: HTMLElement, typed: readonly string[], isOver: () => boolean) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const keys = [...typed];
			const keep = (event: KeyboardEvent) => {
				if (event.key === 'Escape' || isOver()) keys.length = 0;
				if (!isForMenu(event) || isOver()) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				if (event.key !== 'Enter' || !event.repeat) keys.push(event.key);
			};
			box.addEventListener('keydown', keep, true);
			return { keys, keep };
		}),
		({ keep }) => Effect.sync(() => box.removeEventListener('keydown', keep, true))
	);

const typeInMenu = (box: HTMLElement, control: HTMLElement, typed: readonly string[]) =>
	Effect.scoped(
		Effect.gen(function* () {
			const isOpen = () => control.getAttribute('aria-expanded') === 'true';
			const focused = () => {
				const { activeElement } = control.ownerDocument;
				return box.contains(activeElement) ? activeElement : null;
			};
			let hasOpened = false;
			const isOver = () => hasOpened && (!isOpen() || focused() === control);
			const { keys } = yield* keysFor(box, typed, isOver);
			for (let wasOpen = false; !isOpen() || focused() === control; wasOpen ||= isOpen()) {
				if (focused() === null || (wasOpen && !isOpen())) return;
				yield* nextFrame;
			}
			hasOpened = true;
			while (keys.length > 0 && isOpen()) {
				const at = focused();
				const entry =
					at instanceof HTMLInputElement ? at : (box.querySelector('[data-highlighted]') ?? at);
				const key = entry === null ? undefined : keys.shift();
				if (entry instanceof HTMLInputElement && key !== undefined && isLetter(key))
					typeInto(entry, key);
				else if (entry !== null && key !== undefined) press(entry, key);
				yield* nextFrame;
			}
		})
	);

export const TakeOver = Mount.make(
	'TakeOver',
	{ args: { id: Schema.String, kept: Kept }, beforeCommit: true },
	(box: HTMLElement, { id, kept: { focused, opens, pressedBy, text, keys } }) =>
		Effect.gen(function* () {
			const control = controlIn(box, id);
			if (!control) return Component.noop;
			const isInput = control instanceof HTMLInputElement;
			if (focused && (isInput || !opens || pressedBy !== null))
				control.focus({ preventScroll: true });
			if (opens && !isInput) {
				if (control.getAttribute('aria-readonly') !== 'true') yield* typeInMenu(box, control, keys);
				return Component.noop;
			}
			if (text === '' && keys.length === 0) return Component.noop;
			yield* nextFrame;
			if (isInput && text !== '') {
				typeInto(control, text);
				yield* nextFrame;
			}
			for (const key of keys) {
				const { activeElement } = control.ownerDocument;
				const at = activeElement && box.contains(activeElement) ? activeElement : control;
				if (isLetter(key) && at instanceof HTMLInputElement) typeInto(at, key);
				else press(at, key);
				yield* nextFrame;
			}
			return Component.noop;
		})
);
