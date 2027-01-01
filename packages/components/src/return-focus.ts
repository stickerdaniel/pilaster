const MOST_PLACES = 10;

export const returnFocus = (messages: HTMLElement, signal: AbortSignal) => {
	let places: readonly HTMLElement[] = [];
	let isInside = false;
	const goBack = () => {
		messages.focus({ preventScroll: true });
		const found = places.findLast((place) => {
			place.focus({ preventScroll: true });
			return document.activeElement === place;
		});
		isInside = false;
		if (!found) messages.blur();
		return found !== undefined;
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
			const others = places.filter((place) => place.isConnected && place !== target);
			places = [...others, target].slice(-MOST_PLACES);
		},
		{ signal }
	);
	window.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'F6' || event.defaultPrevented || !isInside) return;
			if (goBack()) event.preventDefault();
		},
		{ signal }
	);
};
