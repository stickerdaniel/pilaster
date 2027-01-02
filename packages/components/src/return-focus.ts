const MOST_PLACES = 10;

interface Place {
	readonly element: HTMLElement;
	readonly cell: HTMLElement | null;
}

const takesFocus = (element: HTMLElement | null | undefined) => {
	element?.focus({ preventScroll: true });
	return !!element && document.activeElement === element;
};

const isReached = ({ element, cell }: Place) =>
	takesFocus(element) || takesFocus(cell) || takesFocus(cell?.querySelector<HTMLElement>('a'));

export const returnFocus = (messages: HTMLElement, signal: AbortSignal) => {
	let places: readonly Place[] = [];
	let isInside = false;
	const goBack = () => {
		messages.focus({ preventScroll: true });
		const found = places.findLast(isReached);
		isInside = false;
		if (!found) messages.blur();
	};
	const returnIfLost = () => {
		if (isInside && document.activeElement === document.body) goBack();
	};
	const buttons = new MutationObserver(returnIfLost);
	buttons.observe(messages, { childList: true, subtree: true });
	signal.addEventListener('abort', () => buttons.disconnect());
	messages.addEventListener(
		'focusout',
		({ target, relatedTarget }) => {
			if (relatedTarget || !(target instanceof HTMLElement)) return;
			queueMicrotask(() => {
				if (target === messages) return returnIfLost();
				const goes = !target.isConnected || target.closest('[data-ending-style]');
				if (!goes && document.activeElement === document.body) isInside = false;
			});
		},
		{ signal }
	);
	document.addEventListener(
		'focusin',
		({ target }) => {
			if (!(target instanceof HTMLElement)) return;
			isInside = messages.contains(target);
			if (isInside) return;
			const others = places.filter(({ element }) => element.isConnected && element !== target);
			places = [...others, { element: target, cell: target.closest('td') }].slice(-MOST_PLACES);
		},
		{ signal }
	);
	window.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'F6' || !isInside) return;
			event.preventDefault();
			goBack();
		},
		{ capture: true, signal }
	);
};
