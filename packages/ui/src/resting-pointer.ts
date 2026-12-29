const ENTRY = '[role=option], [role^=menuitem]';

export const ignoreRestingPointer = (signal: AbortSignal) => {
	let isResting = false;
	let last: PointerEvent | undefined;
	let below: Element | undefined;

	const rest = () => {
		isResting = true;
	};
	const wake = () => {
		isResting = false;
		const entered = below;
		below = undefined;
		if (!entered || !last) return;
		const { clientX, clientY, pointerType } = last;
		entered.dispatchEvent(new PointerEvent('pointerenter', { clientX, clientY, pointerType }));
	};
	const see = (event: PointerEvent) => {
		const hasMoved = last?.clientX !== event.clientX || last.clientY !== event.clientY;
		last = event;
		if (isResting && hasMoved) wake();
		const { target, type } = event;
		if (!isResting || !(target instanceof Element) || !target.matches(ENTRY)) return;
		below = type === 'pointerleave' ? undefined : target;
		if (type !== 'pointermove') event.stopImmediatePropagation();
	};

	const options = { capture: true, passive: true, signal };
	window.addEventListener('keydown', rest, options);
	window.addEventListener('wheel', wake, options);
	window.addEventListener('pointerenter', see, options);
	window.addEventListener('pointerleave', see, options);
	window.addEventListener('pointermove', see, options);
};
