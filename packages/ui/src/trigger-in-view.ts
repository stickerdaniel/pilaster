const OPENING = /^( |Enter|ArrowDown|ArrowUp)$/;

export const showTrigger = ({ key }: KeyboardEvent) => {
	const { activeElement: focused } = document;
	if (!OPENING.test(key) || !focused?.ariaHasPopup) return;
	const { top, right, bottom, left } = focused.getBoundingClientRect();
	if (bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth)
		focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
