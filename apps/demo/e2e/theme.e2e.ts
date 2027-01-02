import { expect, type Locator, type Page } from '@playwright/test';
import { dialogIn, open, tabTo, test } from './demo.ts';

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

const surfaceOf = (page: Page, box: Locator) =>
	box.evaluate((node) => {
		const popover = document.body.appendChild(document.createElement('i'));
		popover.style.backgroundColor = 'var(--popover)';
		const { backgroundColor, boxShadow, borderLeftWidth } = getComputedStyle(node);
		const behind = getComputedStyle(document.elementFromPoint(4, 4) ?? document.body);
		const drawn = {
			isPopover: backgroundColor === getComputedStyle(popover).backgroundColor,
			hasRing: / 0px 0px 0px 1px/.test(boxShadow),
			hasShadow: / 0px 10px 15px -3px/.test(boxShadow),
			edge: borderLeftWidth,
			blur: behind.backdropFilter,
			veil: behind.backgroundColor
		};
		popover.remove();
		return drawn;
	});

const BEHIND = { blur: 'blur(4px)', veil: 'oklab(0 0 0 / 0.1)' };

for (const colorScheme of ['light', 'dark'] as const)
	test(`a question and a side panel lie above a blurred page in the ${colorScheme} look`, async ({
		page,
		full
	}) => {
		await page.emulateMedia({ colorScheme });
		await open(page, full, { path: '/locations/new' });
		await page.getByLabel('Name', { exact: true }).fill('Amber Attic');
		await page.getByRole('button', { name: 'Cancel' }).click();
		const question = page.getByRole('alertdialog', { name: 'Discard what you typed?' });
		await expect(question).toBeVisible();
		await expect
			.poll(() => surfaceOf(page, question))
			.toEqual({ isPopover: true, hasRing: true, hasShadow: false, edge: '0px', ...BEHIND });
		const surface = await question.evaluate((node) => getComputedStyle(node).backgroundColor);
		if (colorScheme === 'dark')
			expect(await contrastOf(page, surface, 'var(--background)')).toBeGreaterThan(1.1);
		await page.getByRole('button', { name: 'Discard' }).click();
		await expect(question).toHaveCount(0);
		await page.getByRole('link', { name: 'Bookings' }).first().click();
		await page.getByRole('button', { name: 'New booking' }).click();
		const panel = dialogIn(page);
		await expect(panel).toBeVisible();
		await expect
			.poll(() => surfaceOf(page, panel))
			.toEqual({ isPopover: true, hasRing: false, hasShadow: true, edge: '1px', ...BEHIND });
	});

test('a person sees where the focus is in a contrast theme', async ({ page, full }) => {
	await page.emulateMedia({ forcedColors: 'active' });
	const { settled } = await open(page, full);
	await settled();
	for (const part of [
		page.getByRole('button', { name: 'Toggle sidebar' }),
		page.getByPlaceholder('Search bookings'),
		page.getByRole('button', { name: 'New booking' })
	]) {
		await tabTo(part);
		await expect(part).toHaveCSS('outline-style', 'solid');
		await expect(part).toHaveCSS('outline-width', '2px');
	}
});

for (const colorScheme of ['light', 'dark'] as const)
	test(`a button looks the same while the sidebar that it unfolds is open in the ${colorScheme} look`, async ({
		page,
		full
	}) => {
		await page.emulateMedia({ colorScheme });
		const { settled } = await open(page, full);
		await settled();
		const button = page.getByRole('button', { name: 'Toggle sidebar' });
		const fill = () => button.evaluate((node) => getComputedStyle(node).backgroundColor);
		await expect(button).toHaveAttribute('aria-expanded', 'true');
		const unfolded = await fill();
		await button.press('Enter');
		await expect(button).toHaveAttribute('aria-expanded', 'false');
		await expect.poll(fill).toBe(unfolded);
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
