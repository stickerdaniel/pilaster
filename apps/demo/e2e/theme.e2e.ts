import { expect, type Page } from '@playwright/test';
import { open, test } from './demo.ts';

test.use({ blur: true });

const GLOW = 'color-mix(in oklab, var(--ring) 50%, transparent)';

const contrastOf = (page: Page, top: string, ground: string) =>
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

for (const colorScheme of ['light', 'dark'] as const)
	test(`a person reads the main button and sees where the focus is in the ${colorScheme} look`, async ({
		page,
		full
	}) => {
		await page.emulateMedia({ colorScheme });
		await open(page, full);
		const [text, fill] = await page
			.getByRole('button', { name: 'New booking' })
			.evaluate((node) => {
				const { color, backgroundColor } = getComputedStyle(node);
				return [color, backgroundColor] as const;
			});
		expect(await contrastOf(page, text, fill)).toBeGreaterThan(4.5);
		for (const ground of ['--background', '--card', '--sidebar'])
			expect(await contrastOf(page, GLOW, `var(${ground})`), ground).toBeGreaterThan(3);
	});

test('a person tells a question from the page behind it in the dark look', async ({
	page,
	full
}) => {
	await page.emulateMedia({ colorScheme: 'dark' });
	await open(page, full, { path: '/locations/new' });
	await page.getByLabel('Name', { exact: true }).fill('Amber Attic');
	await page.getByRole('button', { name: 'Cancel' }).click();
	const question = page.getByRole('alertdialog', { name: 'Discard what you typed?' });
	const surface = await question.evaluate((node) => getComputedStyle(node).backgroundColor);
	expect(await contrastOf(page, surface, 'var(--background)')).toBeGreaterThan(1.1);
});

const sharpnessOf = async (
	page: Page,
	clip: { x: number; y: number; width: number; height: number }
) => {
	const picture = (await page.screenshot({ clip, caret: 'hide' })).toString('base64');
	return page.evaluate(async (picture) => {
		const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0));
		const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		const { width, height } = image;
		const pixels = new OffscreenCanvas(width, height).getContext(
			'2d'
		) as OffscreenCanvasRenderingContext2D;
		pixels.drawImage(image, 0, 0);
		const { data } = pixels.getImageData(0, 0, width, height);
		const greens = Array.from({ length: width * height }, (_, at) => data[at * 4 + 1] ?? 0);
		const steps = greens.map((green, at) =>
			at % width ? Math.abs(green - (greens[at - 1] ?? 0)) : 0
		);
		return Math.max(...steps);
	}, picture);
};

test('a person cannot read the form behind a question', async ({ page, full, browserName }) => {
	test.skip(browserName !== 'chromium', 'Only Chromium shows the blur in a picture');
	await open(page, full, { path: '/locations/new' });
	const code = page.getByLabel('Postal code');
	await code.fill('52062 AMBER');
	const cancel = page.getByRole('button', { name: 'Cancel' });
	await cancel.scrollIntoViewIfNeeded();
	const box = await code.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	const text = { x: box.x + 6, y: box.y + 6, width: 90, height: box.height - 12 };
	const readable = await sharpnessOf(page, text);
	await cancel.click();
	await expect(page.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
	await expect.poll(() => sharpnessOf(page, text)).toBeLessThan(readable / 4);
});
