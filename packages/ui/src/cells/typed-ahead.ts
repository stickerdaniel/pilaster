import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { Command, Mount } from 'effect/ui';
import { CELL, type To } from './cells.ts';

interface Key {
	readonly key: string;
	readonly shiftKey: boolean;
}

export interface Ahead {
	readonly text: string;
	readonly to: To | null;
}

export const NOTHING_AHEAD: Ahead = { text: '', to: null };

const TAKES_TEXT = 'input, textarea, select, [contenteditable]';
const TAKES_ENTER = 'button, a, [role=dialog]';

let kept: readonly Key[] = [];
let isKeeping = false;

const isMeant = (target: EventTarget | null) =>
	target instanceof Element &&
	!target.closest(TAKES_TEXT) &&
	(target.closest(`[${CELL}]`) !== null || !target.closest(TAKES_ENTER));

export const startKeeping = () => {
	isKeeping = true;
};

const stopKeeping = () => {
	isKeeping = false;
};

export const forgetKeys = () => {
	stopKeeping();
	kept = [];
};

const keep = (event: KeyboardEvent) => {
	if (!isKeeping) return forgetKeys();
	const { key, shiftKey, ctrlKey, metaKey, altKey, repeat, target } = event;
	if (ctrlKey || metaKey || altKey || !isMeant(target)) return;
	if (key === 'Backspace') kept = kept.slice(0, -1);
	else if (key !== 'Enter' && key.length > 1) return;
	else if (key !== 'Enter' || !repeat) kept = [...kept, { key, shiftKey }];
	event.preventDefault();
	event.stopPropagation();
};

export const keepWhileAsked = (signal: AbortSignal) => {
	document.addEventListener('keydown', keep, { signal, capture: true });
	document.addEventListener('pointerdown', forgetKeys, { signal, capture: true });
	document.addEventListener(
		'focusin',
		({ target }) => {
			if (target instanceof Element && target.matches(`[${CELL}], [${CELL}] a`)) forgetKeys();
		},
		{ signal }
	);
};

export const KeepKeys = Mount.makeStream('KeepKeys', {}, () =>
	Stream.callback<never>(() =>
		Effect.acquireRelease(Effect.sync(startKeeping), () => Effect.sync(stopKeeping))
	)
);

export const ForgetKeys = Command.make('ForgetKeys', {}, () => Effect.sync(forgetKeys));

export const takeKeys = (): Ahead => {
	const end = kept.findIndex(({ key }) => key === 'Enter');
	const typed = end === -1 ? kept : kept.slice(0, end);
	const last = kept[end];
	kept = end === -1 ? [] : kept.slice(end + 1);
	stopKeeping();
	return {
		text: typed.map(({ key }) => key).join(''),
		to: last ? (last.shiftKey ? 'above' : 'below') : null
	};
};
