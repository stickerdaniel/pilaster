import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };

test('the line under an address in a list starts and ends with its text', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/locations' });
	const address = page.locator('tbody a[href^="mailto:"]').first();
	await expect(address).toBeVisible();
	await page.mouse.move(1, 1);
	const box = await address.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	const clip = { x: Math.round(box.x), y: box.y, width: Math.floor(box.width), height: box.height };
	const picture = (await page.screenshot({ clip })).toString('base64');
	const line = await page.evaluate(async (picture) => {
		const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0));
		const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		const { width, height } = image;
		const canvas = document.createElement('canvas');
		Object.assign(canvas, { width, height });
		const pixels = canvas.getContext('2d') as CanvasRenderingContext2D;
		pixels.drawImage(image, 0, 0);
		const drawnIn = (row: number) => {
			const { data } = pixels.getImageData(0, row, width, 1);
			return Array.from({ length: width }, (_, at) => at).filter((at) => (data[at * 4] ?? 0) < 245);
		};
		const [longest = []] = Array.from({ length: height }, (_, row) => drawnIn(row)).toSorted(
			(one, other) => other.length - one.length
		);
		return { width, first: longest.at(0), last: longest.at(-1), drawn: longest.length };
	}, picture);
	expect(line.drawn).toBeGreaterThan(line.width / 2);
	expect(line.first).toBeLessThanOrEqual(1);
	expect(line.last).toBeGreaterThanOrEqual(line.width - 2);
});
