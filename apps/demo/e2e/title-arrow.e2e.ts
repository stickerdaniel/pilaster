import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

test('the arrow of a number on the page of a room stands beside the last word of its title', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(set), { path: `/rooms/${set.rooms[0]?.id}` });
	await settled();
	const title = page.getByRole('link', { name: 'Bookings held over time, last 30 days' });
	await expect(title).toBeVisible();
	const alone = await title.evaluate((link) => {
		const heading = link.parentElement;
		const arrow = link.querySelector('svg');
		const words = document.createTreeWalker(link, NodeFilter.SHOW_TEXT).nextNode();
		if (!heading || !arrow || !words) throw new Error('the title has no text or no arrow');
		const text = document.createRange();
		text.selectNodeContents(words);
		const widths = Array.from({ length: 240 }, (_, index) => 100 + index);
		return widths.filter((width) => {
			heading.style.width = `${width}px`;
			const end = [...text.getClientRects()].at(-1);
			const { left, right, top, bottom } = arrow.getBoundingClientRect();
			const isBeside = end && top < end.bottom && bottom > end.top && left >= end.right;
			return !isBeside || right > heading.getBoundingClientRect().right + 1;
		});
	});
	expect(alone).toEqual([]);
});
