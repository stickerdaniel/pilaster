import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount } from 'effect/ui';
import { isLetter, Kept } from './waiting.ts';

const MOST_FRAMES = 30;

const nextFrame = Effect.callback<void>((resume) => {
	requestAnimationFrame(() => resume(Effect.void));
});

const press = (target: Element, key: string) =>
	target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

const typeInto = (input: HTMLInputElement, text: string) => {
	input.value += text;
	input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
};

export const TakeOver = Mount.make(
	'TakeOver',
	{ args: { id: Schema.String, kept: Kept }, beforeCommit: true },
	(box: HTMLElement, { id, kept: { focused, opens, text, keys } }) =>
		Effect.gen(function* () {
			const control = box.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
			if (!control) return Component.noop;
			const isInput = control instanceof HTMLInputElement;
			if (focused && (isInput || !opens)) control.focus({ preventScroll: true });
			if (text === '' && keys.length === 0) return Component.noop;
			yield* nextFrame;
			const { ownerDocument } = control;
			let target: Element = control;
			for (let frame = 0; opens && !isInput && frame < MOST_FRAMES; frame += 1) {
				const active = ownerDocument.activeElement;
				if (active && active !== control && box.contains(active)) {
					target = active;
					break;
				}
				yield* nextFrame;
			}
			if (isInput && text !== '') {
				typeInto(control, text);
				yield* nextFrame;
			}
			for (const key of keys) {
				if (isLetter(key) && target instanceof HTMLInputElement) typeInto(target, key);
				else press(target, key);
				yield* nextFrame;
			}
			return Component.noop;
		})
);
