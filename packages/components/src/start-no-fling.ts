export const startNoFling = (
	place: HTMLElement,
	signal: AbortSignal,
	isDragged: (target: EventTarget | null) => boolean = () => true
) => {
	const keep = (event: TouchEvent) => {
		if (event.cancelable && isDragged(event.target)) event.preventDefault();
	};
	place.addEventListener('touchmove', keep, { passive: false, signal });
};
