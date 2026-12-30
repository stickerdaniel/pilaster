const LIST = '[data-sortable-list]';
const ROW = '[data-sortable-item]';
const OFFSET = '--sortable-drag-y';

type Listen = (
	type: string,
	listener: EventListenerOrEventListenerObject,
	options?: AddEventListenerOptions | boolean
) => void;

const endGuardWithNextPress = (window: Window, pointer: number) => {
	const press = new AbortController();
	const { signal } = press;
	const { addEventListener } = window;
	const add: Listen = addEventListener.bind(window);
	const addUntilNextPress: Listen = (type, listener, options) => {
		const isGuard = type === 'click' && typeof options === 'object' && options.once;
		add(type, listener, isGuard ? { ...options, signal } : options);
	};
	const restore = () => {
		window.addEventListener = addEventListener;
	};
	const released = ({ pointerId }: PointerEvent) => {
		if (pointerId !== pointer) return;
		window.addEventListener = addUntilNextPress;
		add('pointerup', restore, { once: true, signal });
		add('keydown', () => press.abort(), { capture: true, signal });
	};
	const pressed = ({ isPrimary }: PointerEvent) => isPrimary && press.abort();
	signal.addEventListener('abort', restore, { once: true });
	window.addEventListener('pointerup', released, { capture: true, signal });
	window.addEventListener('pointerdown', pressed, { capture: true, signal });
};

const isDragged = (target: EventTarget | null) => {
	const row = target instanceof Element && target.closest<HTMLElement>(ROW);
	return row && row.style.getPropertyValue(OFFSET) !== '';
};

export const letNextPressThrough = (list: HTMLElement, signal: AbortSignal) => {
	list.addEventListener(
		'pointerdown',
		({ target, isPrimary, pointerId }) => {
			const window = list.ownerDocument.defaultView;
			if (window && isPrimary && target instanceof Element && target.closest(LIST) === list)
				endGuardWithNextPress(window, pointerId);
		},
		{ capture: true, signal }
	);
	const startNoFling = (event: TouchEvent) => {
		if (event.cancelable && isDragged(event.target)) event.preventDefault();
	};
	list.addEventListener('touchmove', startNoFling, { passive: false, signal });
};
