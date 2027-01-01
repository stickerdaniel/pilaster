const FIELD = ':is(form, [data-cell-value]) :focus';
const TOAST = '[data-slot=toast]:not([data-limited])';
const PEEK = 14;

const covers = (messages: HTMLElement, field: Element) => {
	const toasts = messages.querySelectorAll<HTMLElement>(TOAST);
	const height = Math.max(0, ...[...toasts].map((toast) => toast.offsetHeight + PEEK));
	const { left, right, bottom } = messages.getBoundingClientRect();
	const box = field.getBoundingClientRect();
	return box.left < right && box.right > left && box.top < bottom && box.bottom > bottom - height;
};

export const stayOffField = (messages: HTMLElement, signal: AbortSignal) => {
	const place = () => {
		if (messages.matches(':hover, :focus-within')) return;
		const field = document.querySelector(FIELD);
		const isCovered = () => field !== null && covers(messages, field);
		messages.toggleAttribute('data-aside', false);
		messages.toggleAttribute('data-aside', isCovered());
		if (isCovered()) messages.toggleAttribute('data-aside', false);
	};
	const toasts = new MutationObserver(place);
	toasts.observe(messages, { childList: true, subtree: true });
	signal.addEventListener('abort', () => toasts.disconnect());
	document.addEventListener('focusin', place, { signal });
	document.addEventListener('scroll', place, { signal, capture: true, passive: true });
	window.addEventListener('resize', place, { signal });
	messages.addEventListener('pointerleave', place, { signal });
};
