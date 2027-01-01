import type { Page } from '@playwright/test';

export const firstPixel = async (page: Page) => {
	const picture = (await page.screenshot()).toString('base64');
	return page.evaluate(async (picture) => {
		const image = new Image();
		image.src = `data:image/png;base64,${picture}`;
		await image.decode();
		const canvas = document.createElement('canvas');
		const pixels = canvas.getContext('2d') as CanvasRenderingContext2D;
		pixels.drawImage(image, 0, 0);
		return pixels.getImageData(2, 2, 1, 1).data[0];
	}, picture);
};
