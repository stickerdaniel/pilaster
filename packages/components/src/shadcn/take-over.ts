import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, Component, Mount, Renderer } from 'effect/ui';
import { isLetter, Kept } from './waiting.ts';

const MOST_FRAMES = 30;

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
			if (text === '' && keys.length === 0) return Component.noop;
			yield* nextFrame;
			const { ownerDocument } = control;
			const target = () => {
				const active = ownerDocument.activeElement;
				return active && box.contains(active) ? active : control;
			};
			for (let frame = 0; opens && !isInput && frame < MOST_FRAMES; frame += 1) {
				if (target() !== control) break;
				yield* nextFrame;
			}
			if (isInput && text !== '') {
				typeInto(control, text);
				yield* nextFrame;
			}
			for (const key of keys) {
				const at = target();
				if (opens && !isInput && at === control) break;
				if (isLetter(key) && at instanceof HTMLInputElement) typeInto(at, key);
				else press(at, key);
				yield* nextFrame;
			}
			return Component.noop;
		})
);
