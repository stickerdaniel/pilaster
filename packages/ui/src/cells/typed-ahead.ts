import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Command, Mount } from 'effect/ui';
import { CELL, type To } from './cells.ts';

interface Key {
	readonly key: string;
	readonly shiftKey: boolean;
}

interface Ahead {
	readonly text: string;
	readonly to: To | null;
}

const TAKES_TEXT = 'input, textarea, select, [contenteditable]';
const TAKES_ENTER = 'button, a, [role=dialog]';
const HELD_AT_MOST = '5 seconds';

let kept: readonly Key[] = [];
let isKeeping = false;
let hasLeft = false;
let startLimit: (() => void) | undefined;
let after: ReadonlyArray<KeyboardEvent | MouseEvent> = [];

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

const goOn = () => {
	const events = after;
	hasLeft = false;
	after = [];
	for (const event of events) {
		const { target, type } = event;
		if (!(target instanceof Element) || !target.isConnected) continue;
		target.dispatchEvent(
			event instanceof KeyboardEvent ? new KeyboardEvent(type, event) : new MouseEvent(type, event)
		);
	}
};

export const forgetKeys = () => {
	stopKeeping();
	kept = [];
	goOn();
};

const wait = () => {
	if (hasLeft) return;
	hasLeft = true;
	startLimit?.();
};

const holdBack = (event: KeyboardEvent | MouseEvent) => {
	after = [...after, event];
	event.preventDefault();
	event.stopImmediatePropagation();
};

const keep = (event: KeyboardEvent) => {
	const { key, shiftKey, ctrlKey, metaKey, altKey, repeat, target } = event;
	const isPlain = !ctrlKey && !metaKey && !altKey;
	if (hasLeft) {
		const isOnCell = target instanceof Element && target.matches(`[${CELL}]`);
		return isOnCell && isPlain && key !== 'Tab' ? holdBack(event) : undefined;
	}
	if (!isKeeping) return forgetKeys();
	if (!isPlain || !isMeant(target)) return;
	if (key === 'Backspace') kept = kept.slice(0, -1);
	else if (key !== 'Enter' && key.length > 1) return;
	else if (key !== 'Enter' || !repeat) kept = [...kept, { key, shiftKey }];
	event.preventDefault();
	event.stopPropagation();
};

const leave = () => {
	if (kept.length === 0) return forgetKeys();
	wait();
};

export const keepWhileAsked = (signal: AbortSignal) => {
	document.addEventListener('keydown', keep, { signal, capture: true });
	document.addEventListener('pointerdown', leave, { signal, capture: true });
	document.addEventListener(
		'click',
		(event) => {
			if (kept.length === 0) return;
			wait();
			holdBack(event);
		},
		{ signal, capture: true }
	);
	document.addEventListener(
		'focusin',
		({ target }) => {
			if (hasLeft) return;
			if (target instanceof Element && target.matches(`[${CELL}], [${CELL}] a`)) forgetKeys();
		},
		{ signal }
	);
	signal.addEventListener('abort', forgetKeys);
};

export const KeepKeys = Mount.makeStream('KeepKeys', {}, () =>
	Stream.callback<void>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				startKeeping();
				startLimit = () => void Queue.offerUnsafe(queue, undefined);
				if (hasLeft) startLimit();
			}),
			() =>
				Effect.sync(() => {
					stopKeeping();
					startLimit = undefined;
				})
		)
	).pipe(
		Stream.mapEffect(() => Effect.sleep(HELD_AT_MOST)),
		Stream.filter(() => hasLeft)
	)
);

export const ForgetKeys = Command.make('ForgetKeys', {}, () => Effect.sync(forgetKeys));

export const takeKeys = (): Ahead => {
	const end = kept.findIndex(({ key }) => key === 'Enter');
	const typed = end === -1 ? kept : kept.slice(0, end);
	const last = kept[end];
	kept = end === -1 ? [] : kept.slice(end + 1);
	stopKeeping();
	const isAway = hasLeft && kept.length === 0;
	return {
		text: typed.map(({ key }) => key).join(''),
		to: isAway ? 'away' : last ? (last.shiftKey ? 'above' : 'below') : null
	};
};
