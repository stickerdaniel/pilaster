const SEARCH = '[data-combobox-input]:not([data-slot=input])';

export const takeLettersAsTyped = (signal: AbortSignal) => {
	if (!/android/i.test(navigator.userAgent)) return;
	const isSearch = ({ target }: Event) => target instanceof Element && target.matches(SEARCH);
	const type = (event: Event) => {
		if (isSearch(event)) Object.defineProperty(event, 'isComposing', { value: false });
	};
	const leaveOut = (event: Event) => {
		if (isSearch(event)) event.stopImmediatePropagation();
	};
	const options = { capture: true, passive: true, signal };
	for (const name of ['keydown', 'keyup', 'input']) window.addEventListener(name, type, options);
	for (const name of ['compositionstart', 'compositionend'])
		window.addEventListener(name, leaveOut, options);
};
