import type { Page } from '@playwright/test';

export const contrastOf = (page: Page, top: string, ground: string) =>
	page.evaluate(
		([top, ground]) => {
			const pixel = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D;
			const drawn = document.body.appendChild(document.createElement('i'));
			const brightnessWith = (color: string) => {
				drawn.style.color = color;
				pixel.fillStyle = getComputedStyle(drawn).color;
				pixel.fillRect(0, 0, 1, 1);
				const [red = 0, green = 0, blue = 0] = [...pixel.getImageData(0, 0, 1, 1).data].map(
					(part) => (part <= 10 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)
				);
				return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05;
			};
			const under = brightnessWith(ground);
			const over = brightnessWith(top);
			drawn.remove();
			return Math.max(under, over) / Math.min(under, over);
		},
		[top, ground] as const
	);
