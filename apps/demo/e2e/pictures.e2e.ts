import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { holdBack, open, set, test, type Demo } from './demo.ts';
import { catchPickers } from './picker.ts';

const SMALL_MOST = 40_000;
const partCalled = (wanted: string) => set.parts.find(({ name }) => name === wanted)?.id ?? '';
const HINGE = partCalled('Hinge');
const SEAL = partCalled('Rubber seal');
const PICTURED = set.parts.filter(({ photo, archived }) => photo && !archived);

const recordOf = async ({ client }: Demo, id: string) =>
	(await Effect.runPromise(client.PartDetails({ id })))?.record;

const onItsSide = (jpeg: Buffer) => {
	const orientation = [0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
	const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, ...orientation];
	const exif = Buffer.from([...Buffer.from('Exif\0\0'), ...tiff]);
	const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
	return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]);
};

const photoOf = async (page: Page, width = 4000, height = 3000) => {
	const text = await page.evaluate(
		([width, height]) => {
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const pen = canvas.getContext('2d');
			if (!pen) throw new Error('no canvas');
			pen.fillStyle = 'rgb(0 0 255)';
			pen.fillRect(0, 0, width, height);
			pen.fillStyle = 'rgb(255 0 0)';
			pen.fillRect(0, 0, width, height / 2);
			return canvas.toDataURL('image/jpeg', 0.9).split(',')[1] ?? '';
		},
		[width, height] as const
	);
	return Buffer.from(text, 'base64');
};

const looksOf = (page: Page, src: string) =>
	page.evaluate(async (src) => {
		const picture = new Image();
		picture.src = src;
		await picture.decode();
		const { naturalWidth: width, naturalHeight: height } = picture;
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const pen = canvas.getContext('2d');
		pen?.drawImage(picture, 0, 0);
		const isRed = (x: number) => {
			const [red = 0, , blue = 0] = pen?.getImageData(x, height / 2, 1, 1).data ?? [];
			return red > 200 && blue < 60;
		};
		return { width, height, left: isRed(width * 0.1), right: isRed(width * 0.9) };
	}, src);

const tileOf = (page: Page, name: string) =>
	page.getByRole('main').getByRole('button', { name: `Open ${name}` });
const srcOf = async (page: Page, name: string) =>
	(await tileOf(page, name).locator('img').getAttribute('src')) ?? '';
const isDrawn = (page: Page, name: string) =>
	expect
		.poll(() =>
			tileOf(page, name)
				.locator('img')
				.evaluateAll(([img]) => (img instanceof HTMLImageElement ? img.naturalWidth : 0))
		)
		.toBeGreaterThan(0);
const view = (page: Page) => page.getByRole('dialog');

test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

test('a photo on its side stands upright, small in the list and whole after one press', async ({
	page,
	few
}) => {
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	const field = page.getByRole('group', { name: 'Photo (optional)' });
	const buffer = onItsSide(await photoOf(page));
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		field.getByRole('button', { name: 'Choose picture' }).click()
	]);
	await chooser.setFiles({ name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer });
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Edit Hinge' })).toBeHidden();
	expect((await recordOf(few, HINGE))?.photo).toMatchObject({
		name: 'IMG_1.jpg',
		type: 'image/jpeg',
		size: buffer.length
	});

	await open(page, few, { path: '/parts' });
	await isDrawn(page, 'IMG_1.jpg');
	const small = new URL(await srcOf(page, 'IMG_1.jpg'), page.url()).href;
	const upright = { left: false, right: true };
	expect(await looksOf(page, small)).toEqual({ width: 240, height: 320, ...upright });
	const { length } = await (await page.request.get(small)).body();
	expect(length).toBeLessThan(SMALL_MOST);

	await tileOf(page, 'IMG_1.jpg').click();
	await expect(view(page)).toContainText('3000 x 4000');
	expect(page.url()).toMatch(/\/parts$/);
	const whole = await view(page).getByRole('img', { name: 'IMG_1.jpg' }).getAttribute('src');
	expect(await looksOf(page, whole ?? '')).toEqual({ width: 3000, height: 4000, ...upright });
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		view(page).getByRole('button', { name: 'Download original' }).click()
	]);
	expect(download.suggestedFilename()).toBe('IMG_1.jpg');
});

test('the pictures of a list cost one request, and no row moves while they load', async ({
	page,
	few
}) => {
	const { held, release } = await holdBack(page, 'PartPictures');
	await open(page, few, { path: '/parts' });
	const rows = page.getByRole('main').getByRole('row');
	await expect.poll(() => held.length).toBe(1);
	const heights = () =>
		rows.evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
	const before = await heights();
	release();
	for (const { photo } of PICTURED) await isDrawn(page, photo?.name ?? '');
	expect(await heights()).toEqual(before);
	expect(new Set(before.slice(1)).size).toBe(1);
	expect(held).toHaveLength(1);
	for (const { photo } of PICTURED) expect(held[0]).toContain(photo?.key ?? 'none');
});

test('a reload takes the small pictures from the browser', async ({ page, few }) => {
	const name = 'Rubber seal.jpg';
	const path = '/parts';
	await open(page, few, { path });
	await isDrawn(page, name);
	const first = await srcOf(page, name);
	await page.reload();
	await isDrawn(page, name);
	expect(await srcOf(page, name)).toBe(first);
	const sent = await page.evaluate(
		(src) =>
			performance
				.getEntriesByName(new URL(src, location.href).href)
				.map((entry) => (entry instanceof PerformanceResourceTiming ? entry.transferSize : -1)),
		first
	);
	expect(sent).toEqual([0]);
});

test('a picture that the storage lost leaves a mark with its name', async ({ page, few }) => {
	await page.route('**/api/files?*', (route) => route.fulfill({ status: 404 }));
	const name = 'Rubber seal.jpg';
	await open(page, few, { path: '/parts' });
	const cell = page
		.getByRole('main')
		.getByRole('cell')
		.filter({ has: page.getByRole('button', { name: `Open ${name}` }) });
	await expect(cell).toHaveText(name);
	await expect(cell.locator('svg')).toBeVisible();
	await tileOf(page, name).click();
	await expect(view(page).getByRole('alert')).toHaveText('The picture could not be shown.');
});

test('the keys open and close a picture, and the focus comes back', async ({ page, few }) => {
	await open(page, few, { path: `/parts/${SEAL}` });
	const tile = tileOf(page, 'Rubber seal.jpg');
	await tile.focus();
	await page.keyboard.press('Enter');
	await expect(view(page).getByRole('img')).toBeVisible();
	await expect(view(page).getByRole('button', { name: 'Close' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(view(page)).toBeHidden();
	await expect(tile).toBeFocused();
});

test('a picture in a part shows in the form and on the page', async ({ page, few }) => {
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	await page.getByRole('button', { name: 'Add picture' }).click();
	const field = page.getByRole('group', { name: 'Photo (optional)' }).last();
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		field.getByRole('button', { name: 'Choose picture' }).click()
	]);
	const buffer = await photoOf(page, 900, 600);
	await chooser.setFiles({ name: 'above.jpg', mimeType: 'image/jpeg', buffer });
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Edit Hinge' })).toBeHidden();
	await isDrawn(page, 'above.jpg');
	const { settled: again } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await again();
	const form = page.getByRole('dialog', { name: 'Edit Hinge' });
	const saved = form.getByRole('button', { name: 'Open above.jpg' });
	if (!(await saved.isVisible())) await form.locator('[data-at=line]').last().click();
	await saved.click();
	await expect(page.getByRole('dialog', { name: 'above.jpg' })).toContainText('900 x 600');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a picture fills the screen, and its button stands below it', async ({ page, few }) => {
		await open(page, few, { path: `/parts/${SEAL}` });
		await tileOf(page, 'Rubber seal.jpg').tap();
		await expect(view(page).getByRole('img')).toBeVisible();
		await expect
			.poll(() => view(page).boundingBox())
			.toEqual({ x: 0, y: 0, width: 390, height: 844 });
		const button = view(page).getByRole('button', { name: 'Download original' });
		expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(40);
	});
});
