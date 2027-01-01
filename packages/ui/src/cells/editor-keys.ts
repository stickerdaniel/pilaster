import * as Effect from 'effect/Effect';
import { Mount, Subscription } from 'effect/ui';
import { isInPage } from '../focus.ts';
import type { To } from './cells.ts';
import { forgetKeys, takeKeys } from './typed-ahead.ts';

export interface Pressed {
	readonly to: To;
	readonly how: 'key' | 'leave';
	readonly bad: boolean;
	readonly searched: boolean;
}

interface Keys<Msg> {
	readonly pressed: (pressed: Pressed) => Msg;
	readonly picks: () => Msg;
	readonly drops: () => Msg;
}

const VALUE = '[data-cell-value]';
const TYPED = '[data-typed]';
const PICKS =
	'[aria-expanded=true]:not([data-slot=input]), [data-slot=input][aria-activedescendant]';

const takesText = (value: HTMLElement | null): value is HTMLInputElement =>
	value instanceof HTMLInputElement &&
	(value.role !== 'combobox' || value.matches('[data-slot=input]')) &&
	(value.type === 'text' || value.type === 'number');

const typeAhead = (value: HTMLElement | null): { readonly to: To | null } => {
	if (!takesText(value)) {
		forgetKeys();
		return { to: null };
	}
	const { text, to } = takeKeys();
	const typed = value.type === 'number' ? text.replaceAll(/[^\d.+-]/g, '') : text;
	if (typed !== '') document.execCommand('insertText', false, typed);
	return { to };
};

const inputIn = (box: Element | null) => box?.querySelector<HTMLInputElement>('input') ?? null;

const isPicked = (box: Element) => box.querySelector(PICKS) !== null;
const isSearched = (box: Element) => isPicked(box) && Boolean(inputIn(box)?.value);

const isUndo = ({ key, shiftKey, altKey }: KeyboardEvent) =>
	key.toLowerCase() === 'z' && !shiftKey && !altKey;

export const isUnfinished = (id: string) =>
	inputIn(document.getElementById(id))?.validity.badInput ?? false;

export const FocusValue = Mount.make('FocusValue', {}, (box: HTMLElement) =>
	Effect.sync(() => {
		if (box.querySelector('[aria-expanded=true]')) return typeAhead(null);
		const value = box.querySelector<HTMLElement>(`${VALUE} :is(input, button), [data-cell-note]`);
		const before = document.activeElement;
		value?.setAttribute('autofocus', '');
		value?.focus();
		if (value instanceof HTMLInputElement) value.select();
		const ahead = typeAhead(value);
		if (ahead.to === 'away' && isInPage(before)) before.focus({ preventScroll: true });
		return ahead;
	})
);

const directionOf = ({ key, shiftKey }: KeyboardEvent): To =>
	key === 'Enter' ? (shiftKey ? 'above' : 'below') : shiftKey ? 'before' : 'next';

export const editorKeys = <Msg>(id: string, inDrawer: boolean, keys: Keys<Msg>) =>
	Subscription.direct<null, Msg>('editorKeys', [id, inDrawer], null, (_, { emit }) => {
		const listening = new AbortController();
		const { signal } = listening;
		const boxOf = (target: EventTarget | null) =>
			target instanceof Element ? target.closest(`#${CSS.escape(id)}[role=group]`) : null;
		let searched = false;
		const press = (to: To, how: Pressed['how']) =>
			emit(keys.pressed({ to, how, bad: isUnfinished(id), searched }));
		let after: To | undefined;
		let tabbed: To | undefined;

		document.addEventListener(
			'keydown',
			(event) => {
				const box = boxOf(event.target);
				after = undefined;
				if (!box || event.isComposing) return;
				const { key, ctrlKey, metaKey, altKey } = event;
				if (ctrlKey || metaKey || altKey) {
					event.stopPropagation();
					if (!isUndo(event) || box.matches(TYPED) || isSearched(box)) return;
					event.preventDefault();
					return document.dispatchEvent(new KeyboardEvent('keydown', event));
				}
				if (key === 'Escape') {
					event.preventDefault();
					event.stopPropagation();
					return emit(keys.drops());
				}
				const isInValue = event.target instanceof Element && event.target.closest(VALUE) !== null;
				if ((key !== 'Enter' && key !== 'Tab') || !isInValue || (inDrawer && key === 'Tab')) return;
				const isPicking = isPicked(box);
				searched = isSearched(box);
				if (isPicking && key === 'Enter') {
					after = tabbed ?? directionOf(event);
					return emit(keys.picks());
				}
				event.preventDefault();
				event.stopPropagation();
				if (event.repeat) return;
				if (!searched) return press(directionOf(event), 'key');
				tabbed = directionOf(event);
				event.target?.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
				);
				tabbed = undefined;
			},
			{ signal, capture: true }
		);
		document.addEventListener(
			'keydown',
			() => {
				if (after) press(after, 'key');
				after = undefined;
			},
			{ signal }
		);
		if (!inDrawer)
			document.addEventListener(
				'focusout',
				(event) => {
					if (!boxOf(event.target) || document.activeElement === event.target) return;
					if (!boxOf(event.relatedTarget)) press('away', 'leave');
				},
				{ signal }
			);
		return () => listening.abort();
	});
