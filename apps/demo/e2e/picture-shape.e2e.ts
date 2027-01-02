import { deflateSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, tabTo, test, type Demo } from './demo.ts';
import { fingerOn, swipe } from './finger.ts';
import { catchPickers } from './picker.ts';
import { BLUE_AVIF, CLEAR_WEBP, MOVING_GIF } from './samples.ts';

const HINGE = set.parts.find(({ name }) => name === 'Hinge')?.id ?? '';
const EDIT = { path: `/parts/${HINGE}/edit` };
const PHONE = { width: 390, height: 844 };

interface Look {
	readonly type?: string;
	readonly size?: readonly [width: number, height: number];
	readonly turned?: boolean;
	readonly clear?: boolean;
}
interface Chosen {
	readonly name: string;
	readonly mimeType: string;
	readonly buffer: Buffer;
}

const onItsSide = (jpeg: Buffer) => {
	const orientation = [0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
	const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, ...orientation];
	const exif = Buffer.from([...Buffer.from('Exif\0\0'), ...tiff]);
	const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
	return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]);
};

const photoOf = async (
	page: Page,
	name: string,
	{ type = 'image/jpeg', size = [1600, 900], turned = false, clear = false }: Look = {}
): Promise<Chosen> => {
	const text = await page.evaluate(
		([type, [width, height], clear]) => {
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const pen = canvas.getContext('2d');
			if (!pen) throw new Error('no canvas');
			for (const [at, color] of ['red', 'lime', 'blue', 'yellow'].entries()) {
				pen.fillStyle = color;
				if (!clear || at < 3) pen.fillRect((width / 4) * at, 0, width / 4, height);
			}
			pen.fillStyle = 'black';
			pen.fillRect(0, 0, width, height / 10);
			return canvas.toDataURL(type, 0.9).split(',')[1] ?? '';
		},
		[type, size, clear] as const
	);
	const bytes = Buffer.from(text, 'base64');
	return { name, mimeType: type, buffer: turned ? onItsSide(bytes) : bytes };
};

const crc = (bytes: Buffer) => {
	let all = 0xffffffff;
	for (const byte of bytes) {
		all ^= byte;
		for (let bit = 0; bit < 8; bit += 1) all = (all >>> 1) ^ (all & 1 ? 0xedb88320 : 0);
	}
	return (all ^ 0xffffffff) >>> 0;
};
const grainy = (width: number, height: number) => {
	const chunk = (name: string, body: Buffer) => {
		const named = Buffer.concat([Buffer.from(name), body]);
		const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
		size.writeUInt32BE(body.length);
		sum.writeUInt32BE(crc(named));
		return Buffer.concat([size, named, sum]);
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head.writeUInt8(8, 8);
	const rows = Buffer.alloc((width + 1) * height);
	let seed = 7;
	for (let at = 0; at < rows.length; at += 1) {
		seed = (seed * 48271) % 2147483647;
		rows[at] = at % (width + 1) === 0 ? 0 : seed & 255;
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', head),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
};

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Choose the part that shows' });
const frame = (page: Page) => dialog(page).getByRole('group', { name: 'The part that shows' });
const photo = (page: Page) => dialog(page).locator('[data-slot=photo]');
const size = (page: Page) => dialog(page).getByRole('slider', { name: 'Size' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const single = (page: Page) => page.getByRole('group', { name: 'Photo (optional)' });
const gallery = (page: Page) => page.getByRole('group', { name: 'Pictures', exact: true }).last();
const rows = (page: Page) => gallery(page).locator('[data-part]');

const start = async (page: Page, few: Demo) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
};
const choose = async (page: Page, press: string, files: Chosen | readonly Chosen[]) => {
	const place = press.endsWith('pictures') ? gallery(page) : single(page);
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		place.getByRole('button', { name: press }).click()
	]);
	await chooser.setFiles([files].flat());
};
const uploaded = (page: Page) =>
	expect(page.getByRole('main').or(page.getByRole('dialog')).getByRole('progressbar')).toHaveCount(
		0
	);
const save = async (page: Page) => {
	await button(page, 'Save').click();
	await expect(button(page, 'Save')).toBeHidden();
};
const recordOf = async ({ client }: Demo) =>
	(await Effect.runPromise(client.PartDetails({ id: HINGE })))?.record;

const partOf = async (page: Page) => {
	const [whole, part] = await Promise.all([photo(page).boundingBox(), frame(page).boundingBox()]);
	if (!whole || !part) throw new Error('no frame');
	const share = (value: number, all: number) => Math.round((value / all) * 100) / 100;
	return {
		left: share(part.x - whole.x, whole.width),
		top: share(part.y - whole.y, whole.height),
		width: share(part.width, whole.width),
		height: share(part.height, whole.height)
	};
};
const isAt = (page: Page, part: Partial<Awaited<ReturnType<typeof partOf>>>) =>
	expect.poll(() => partOf(page)).toMatchObject(part);
const middleOf = async (page: Page) => {
	await frame(page).click({ trial: true });
	const box = await frame(page).boundingBox();
	if (!box) throw new Error('no frame');
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

const looksOf = async (
	page: Page,
	few: Demo,
	key: string,
	places: ReadonlyArray<[number, number]>
) => {
	const file = await Effect.runPromise(few.client.PartFile({ id: HINGE, key }));
	return page.evaluate(
		async ([address, places]) => {
			const picture = await createImageBitmap(await (await fetch(address)).blob());
			const { width, height } = picture;
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const pen = canvas.getContext('2d');
			if (!pen) throw new Error('no canvas');
			pen.drawImage(picture, 0, 0);
			const colors = places.map(([x, y]) => {
				const { data } = pen.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1);
				const [red = 0, green = 0, blue = 0, alpha = 0] = data;
				if (alpha < 20) return 'none';
				const isOn = [red, green, blue].map((each) => (each > 128 ? 1 : 0)).join('');
				const names: Readonly<Record<string, string>> = {
					'100': 'red',
					'010': 'lime',
					'001': 'blue',
					'110': 'yellow',
					'111': 'white',
					'000': 'black'
				};
				return names[isOn] ?? isOn;
			});
			return { width, height, colors };
		},
		[file?.address ?? '', places] as const
	);
};

test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

const take = async (page: Page) => {
	await expect(frame(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeHidden();
};

const smaller = async (page: Page, times: number) => {
	if (times === 0) return;
	await dialog(page).getByRole('button', { name: 'Smaller' }).click();
	await smaller(page, times - 1);
};

test('a person drags the frame with the mouse, and the storage gets that part', async ({
	page,
	few
}) => {
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await expect(dialog(page)).toContainText('bench.jpg');
	await expect(frame(page)).toBeFocused();
	await isAt(page, { left: 0.08, top: 0, width: 0.84, height: 1 });
	const { x, y, box } = await middleOf(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 50, y, { steps: 3 });
	await page.mouse.move(x + 600, y, { steps: 3 });
	await page.mouse.up();
	await isAt(page, { left: 0.16, width: 0.84 });
	const corner = { x: box.x + box.width * (0.16 / 0.84 - 0.08 / 0.84), y: box.y };
	await page.mouse.move(corner.x, corner.y);
	await page.mouse.down();
	await page.mouse.move(corner.x + box.width / 2, corner.y + box.height / 2, { steps: 4 });
	await page.mouse.up();
	await isAt(page, { left: 0.58, top: 0.5, width: 0.42, height: 0.5 });
	await dialog(page).getByRole('button', { name: 'Use this part' }).click();
	await expect(dialog(page)).toBeHidden();
	await expect(single(page)).toContainText('Cut to 3:2, ');
	await uploaded(page);
	await save(page);
	const { photo } = (await recordOf(few)) ?? {};
	expect(photo).toMatchObject({ name: 'bench.jpg', type: 'image/jpeg' });
	const { width, height, colors } = await looksOf(page, few, photo?.key ?? '', [
		[0.1, 0.5],
		[0.9, 0.5]
	]);
	expect(colors).toEqual(['blue', 'yellow']);
	expect(Math.abs(width - 675)).toBeLessThan(5);
	expect(height).toBe(Math.round((width / 3) * 2));
});

test('a press in the photo moves the frame, and the buttons beside the slider change it', async ({
	page,
	few
}) => {
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await smaller(page, 5);
	await isAt(page, { left: 0.2, width: 0.61 });
	const box = await photo(page).boundingBox();
	if (!box) throw new Error('no photo');
	await page.mouse.click(box.x + 5, box.y + box.height - 5);
	await isAt(page, { left: 0, top: 0.28 });
	await dialog(page).getByRole('button', { name: 'Larger' }).click();
	await isAt(page, { left: 0, width: 0.66 });
	await smaller(page, 6);
	await expect(dialog(page)).toContainText('600 × 400 pixels is the smallest part.');
	await expect(dialog(page).getByRole('button', { name: 'Smaller' })).toBeDisabled();
	await expect(size(page)).toHaveAttribute('aria-valuetext', '600 × 400 pixels');
});

test('a person cuts with the keys alone and stands on the picture afterwards', async ({
	page,
	few
}) => {
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await expect(frame(page)).toBeFocused();
	await page.keyboard.press('-');
	await isAt(page, { left: 0.1, top: 0.03, width: 0.8 });
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowDown');
	await isAt(page, { left: 0.11, top: 0.05 });
	await page.keyboard.press('Shift+ArrowLeft');
	await page.keyboard.press('Shift+ArrowLeft');
	await page.keyboard.press('+');
	await isAt(page, { left: 0, width: 0.84 });
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeHidden();
	await expect(single(page)).toContainText('Cut to 3:2');
	await expect(single(page).locator(':focus')).toHaveCount(1);
	await uploaded(page);
	await save(page);
	expect((await recordOf(few))?.photo).toMatchObject({ name: 'bench.jpg' });
});

test('"Cancel" and Escape keep the picture that stood there before', async ({ page, few }) => {
	await start(page, few);
	const fits = await photoOf(page, 'fits.jpg', { size: [1200, 800] });
	await choose(page, 'Choose picture', fits);
	await expect(single(page)).toContainText('fits.jpg');
	await expect(dialog(page)).toHaveCount(0);
	await uploaded(page);
	for (const leave of [
		() => page.keyboard.press('Escape'),
		() => dialog(page).getByRole('button', { name: 'Cancel' }).click()
	]) {
		await choose(page, 'Replace', await photoOf(page, 'bench.jpg'));
		await expect(frame(page)).toBeFocused();
		await leave();
		await expect(dialog(page)).toBeHidden();
		await expect(single(page)).toContainText('fits.jpg');
		await expect(single(page)).not.toContainText('bench.jpg');
	}
	await save(page);
	expect((await recordOf(few))?.photo).toMatchObject({
		name: 'fits.jpg',
		size: fits.buffer.length
	});
});

test('a photo that its camera turned comes out upright', async ({ page, few }) => {
	await start(page, few);
	const turned = await photoOf(page, 'IMG_1.jpg', { size: [2000, 1500], turned: true });
	await choose(page, 'Choose picture', turned);
	await isAt(page, { left: 0, top: 0.25, width: 1, height: 0.5 });
	await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('Shift+ArrowUp');
	await isAt(page, { top: 0 });
	await page.keyboard.press('Enter');
	await expect(single(page)).toContainText('Cut to 3:2');
	await uploaded(page);
	await save(page);
	const look = await looksOf(page, few, (await recordOf(few))?.photo?.key ?? '', [
		[0.5, 0.1],
		[0.5, 0.9],
		[0.97, 0.5]
	]);
	expect(look).toEqual({ width: 1500, height: 1000, colors: ['red', 'lime', 'black'] });
});

test('six photos share one dialog, and one press takes them in their order', async ({
	page,
	few
}) => {
	await start(page, few);
	const files = [
		await photoOf(page, 'one.jpg'),
		await photoOf(page, 'two.jpg', { size: [900, 1200] }),
		await photoOf(page, 'hall.jpg', { size: [1200, 800] }),
		await photoOf(page, 'four.jpg', { size: [1000, 1000] }),
		await photoOf(page, 'old.jpg', { size: [480, 360] }),
		await photoOf(page, 'six.jpg')
	];
	await choose(page, 'Choose pictures', files);
	await expect(dialog(page)).toContainText(
		'4 of 5 photos need another shape. hall.jpg fits as it is.'
	);
	const strip = dialog(page).getByRole('listbox', { name: 'Photos' });
	await expect(strip.getByRole('option')).toHaveCount(4);
	await expect(strip.getByRole('option', { name: 'one.jpg' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press('Shift+ArrowRight');
	await strip.getByRole('option', { name: 'one.jpg' }).focus();
	await page.keyboard.press('ArrowRight');
	await expect(strip.getByRole('option', { name: 'two.jpg' })).toBeFocused();
	await isAt(page, { left: 0, top: 0.25, width: 1 });
	await page.keyboard.press('ArrowLeft');
	await isAt(page, { left: 0.16 });
	await dialog(page).getByRole('button', { name: 'Use these 4 parts' }).click();
	await expect(dialog(page)).toBeHidden();
	await expect(rows(page)).toHaveCount(5);
	await expect(gallery(page).getByRole('alert')).toContainText(
		'It has 480 × 360 pixels, the least is 600 × 400.'
	);
	await uploaded(page);
	await expect(rows(page).nth(0)).toContainText('First, Cut to 3:2, ');
	await expect(rows(page).nth(2)).not.toContainText('Cut to');
	await save(page);
	const views = (await recordOf(few))?.pictures?.map(({ photo }) => photo?.name);
	expect(views).toEqual(['one.jpg', 'two.jpg', 'hall.jpg', 'four.jpg', 'six.jpg']);
});

test('"Cancel" drops the photos that the dialog asks about and keeps the others', async ({
	page,
	few
}) => {
	await start(page, few);
	await choose(page, 'Choose pictures', [
		await photoOf(page, 'one.jpg'),
		await photoOf(page, 'hall.jpg', { size: [1200, 800] })
	]);
	await expect(dialog(page)).toContainText('one.jpg needs another shape. hall.jpg fits as it is.');
	await expect(dialog(page).getByRole('listbox')).toHaveCount(0);
	await dialog(page).getByRole('button', { name: 'Cancel' }).click();
	await expect(rows(page)).toHaveCount(1);
	await expect(rows(page)).toContainText('hall.jpg');
});

test('a person changes the part until the save, and the whole photo is there', async ({
	page,
	few
}) => {
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await take(page);
	await uploaded(page);
	await choose(page, 'Choose pictures', await photoOf(page, 'view.jpg'));
	await take(page);
	await uploaded(page);
	const first = await single(page).getByText('Cut to 3:2').textContent();
	for (const open of [
		single(page).getByRole('button', { name: 'Change part: bench.jpg' }),
		gallery(page).getByRole('button', { name: 'Change part: view.jpg' })
	]) {
		await open.click();
		await isAt(page, { left: 0.08, top: 0, width: 0.84 });
		await size(page).focus();
		await page.keyboard.press('Home');
		await isAt(page, { left: 0.31, width: 0.38 });
		await dialog(page).getByRole('button', { name: 'Use this part' }).click();
		await expect(dialog(page)).toBeHidden();
		await uploaded(page);
	}
	await expect(single(page).getByText('Cut to 3:2')).not.toHaveText(first ?? '');
	await single(page).getByRole('button', { name: 'Change part: bench.jpg' }).click();
	await isAt(page, { left: 0.31, width: 0.38 });
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeHidden();
	await save(page);
	const { photo, pictures } = (await recordOf(few)) ?? {};
	for (const key of [photo?.key, pictures?.[0]?.photo?.key])
		expect(await looksOf(page, few, key ?? '', [[0.5, 0.5]])).toMatchObject({
			width: 600,
			height: 400
		});
	await open(page, few, EDIT);
	await expect(single(page).getByRole('button', { name: 'Replace bench.jpg' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Change part/ })).toHaveCount(0);
});

test('a photo with too few pixels, a broken one and a part above the limit say so', async ({
	page,
	few
}) => {
	await start(page, few);
	const reason = single(page).getByRole('alert');
	await choose(page, 'Choose picture', await photoOf(page, 'old.jpg', { size: [599, 900] }));
	await expect(reason).toHaveText('old.jpg: It has 599 × 900 pixels, the least is 600 × 400.');
	const broken = { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(500, 7) };
	await choose(page, 'Add picture', broken);
	await expect(reason).toHaveText(
		'broken.jpg: This browser cannot open the picture. Choose another one.'
	);
	const buffer = grainy(2400, 1900);
	expect(buffer.length).toBeLessThan(5_000_000);
	await choose(page, 'Add picture', { name: 'grain.png', mimeType: 'image/png', buffer });
	await take(page);
	await expect(reason).toHaveText(
		/^grain\.png: The part has \d+(\.\d)? MB, the limit is 5 MB\. Choose a smaller part\.$/
	);
	await expect(dialog(page)).toBeHidden();
	await expect(page.getByText('No unsaved changes')).toBeVisible();
});

test('"Save" waits for the picture that the browser still opens, and for its part', async ({
	page,
	few
}) => {
	await start(page, few);
	const arrived = Promise.withResolvers<void>();
	await page.route('**/assets/cut-pictures-*.js', async (route) => {
		await arrived.promise;
		await route.continue();
	});
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await button(page, 'Save').click();
	await expect(page.getByText('Saving will start after the picture.')).toBeVisible();
	arrived.resolve();
	await expect(frame(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(
		page.getByRole('button', { name: 'Save', exact: true, includeHidden: true })
	).toBeHidden();
	expect((await recordOf(few))?.photo).toMatchObject({ name: 'bench.jpg' });
});

test('a picture whose question does not arrive is refused, and the next try asks', async ({
	page,
	few
}) => {
	await start(page, few);
	await page.route('**/assets/cut-pictures-*.js', (route) => route.abort());
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await expect(single(page).getByRole('alert')).toHaveText(
		'bench.jpg: The connection was lost. Choose the picture again.'
	);
	await page.unroute('**/assets/cut-pictures-*.js');
	await choose(page, 'Add picture', await photoOf(page, 'bench.jpg'));
	await expect(frame(page)).toBeFocused();
});

test('each type arrives as the one that the browser can write', async ({ page, few }) => {
	await start(page, few);
	const written = await page.evaluate(() =>
		document.createElement('canvas').toDataURL('image/webp')
	);
	const webp = written.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
	const kinds = [
		{
			file: await photoOf(page, 'clear.png', { type: 'image/png', clear: true }),
			type: 'image/png'
		},
		{ file: MOVING_GIF, type: 'image/jpeg' },
		{ file: BLUE_AVIF, type: 'image/jpeg' },
		{ file: CLEAR_WEBP, type: webp }
	];
	await choose(
		page,
		'Choose pictures',
		kinds.map(({ file }) => file)
	);
	await dialog(page).getByRole('button', { name: 'Use these 4 parts' }).click();
	await expect(rows(page)).toHaveCount(4);
	await uploaded(page);
	await save(page);
	const pictures = (await recordOf(few))?.pictures ?? [];
	expect(pictures.map(({ photo }) => photo?.type)).toEqual(kinds.map(({ type }) => type));
	expect(pictures.map(({ photo }) => photo?.name)).toEqual([
		'clear.png',
		'moves.jpg',
		'view.jpg',
		webp === 'image/webp' ? 'clear.webp' : 'clear.jpg'
	]);
	const right: Array<[number, number]> = [[0.95, 0.5]];
	const colors = await Promise.all(
		pictures.map(async ({ photo }) => (await looksOf(page, few, photo?.key ?? '', right)).colors[0])
	);
	expect(colors).toEqual(['none', 'white', 'blue', webp === 'image/webp' ? 'none' : 'white']);
});

test('a finger moves the frame, and two fingers change its size', async ({
	browser,
	browserName,
	few
}) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true });
	const page = await context.newPage();
	await catchPickers(page, browserName);
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await expect(frame(page)).toBeFocused();
	await isAt(page, { left: 0.08 });
	const { x, y } = await middleOf(page);
	const finger = await fingerOn(page, browserName, x, y);
	await finger.move(y + 40, x - 60);
	await finger.move(y + 80, x - 120);
	await finger.end();
	await isAt(page, { left: 0, top: 0, width: 0.84 });
	await expect(dialog(page)).toBeVisible();
	const pinch = async (type: string, id: number, x: number) =>
		frame(page).dispatchEvent(type, {
			bubbles: true,
			pointerId: id,
			pointerType: 'touch',
			button: 0,
			clientX: x,
			clientY: y
		});
	await pinch('pointerdown', 21, x - 80);
	await pinch('pointerdown', 22, x + 80);
	await pinch('pointermove', 21, x - 40);
	await pinch('pointermove', 22, x + 40);
	await pinch('pointerup', 21, x - 40);
	await pinch('pointermove', 22, x + 90);
	await pinch('pointerup', 22, x + 90);
	await isAt(page, { left: 0.21, width: 0.42 });
	await dialog(page).getByRole('button', { name: 'Use this part' }).tap();
	await expect(dialog(page)).toBeHidden();
	await expect(single(page)).toContainText('Cut to 3:2');
	await expect(single(page).getByRole('button', { name: 'Change part' })).toBeVisible();
	await context.close();
});

test('a tap counts right after a fast swipe on the frame', async ({
	browser,
	browserName,
	few
}) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true });
	const page = await context.newPage();
	await catchPickers(page, browserName);
	await start(page, few);
	await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
	await expect(frame(page)).toBeFocused();
	await isAt(page, { left: 0.08 });
	const { x, y } = await middleOf(page);
	await swipe(page, browserName, { x, y }, -120);
	await isAt(page, { left: 0 });
	await dialog(page).getByRole('button', { name: 'Use this part' }).tap();
	await expect(dialog(page)).toBeHidden();
	await context.close();
});

test('a photo of 40 megapixels ends with its part on a phone', async ({
	browser,
	browserName,
	few
}) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true });
	const page = await context.newPage();
	await catchPickers(page, browserName);
	await start(page, few);
	const large = await photoOf(page, 'large.jpg', { size: [7296, 5472] });
	await choose(page, 'Choose picture', large);
	await dialog(page).getByRole('button', { name: 'Use this part' }).tap();
	await expect(dialog(page)).toBeHidden();
	await expect(single(page)).toContainText('Cut to 3:2');
	await uploaded(page);
	await save(page);
	const look = await looksOf(page, few, (await recordOf(few))?.photo?.key ?? '', [
		[0.1, 0.5],
		[0.9, 0.5]
	]);
	expect(look).toEqual({ width: 5016, height: 3344, colors: ['red', 'yellow'] });
	await context.close();
});

test('a browser that has no room to cut a photo asks for a smaller one', async ({ page, few }) => {
	await start(page, few);
	const large = await photoOf(page, 'large.jpg');
	await page.evaluate(() => {
		globalThis.createImageBitmap = () => Promise.reject(new DOMException('no room'));
	});
	await choose(page, 'Choose picture', large);
	await dialog(page).getByRole('button', { name: 'Use this part' }).click();
	await expect(dialog(page)).toBeHidden();
	await expect(single(page).getByRole('alert')).toHaveText(
		'large.jpg: This browser cannot cut the picture. Choose a smaller one.'
	);
});

test.describe('on a touch screen', () => {
	test.use({ hasTouch: true });

	test('a person sees the focus on the size and moves it with a press below the line', async ({
		page,
		few
	}) => {
		await start(page, few);
		await choose(page, 'Choose picture', await photoOf(page, 'bench.jpg'));
		await tabTo(size(page));
		const thumb = dialog(page).locator('[data-slot=slider-thumb]');
		await expect
			.poll(() => thumb.evaluate((node) => getComputedStyle(node).boxShadow))
			.toContain('0px 0px 0px 4px');
		await page.emulateMedia({ forcedColors: 'active' });
		await expect(thumb).toHaveCSS('outline-style', 'solid');
		await page.emulateMedia({ forcedColors: 'none' });
		const line = await dialog(page).locator('[data-slot=slider-track]').boundingBox();
		if (!line) throw new Error('no line');
		const middle = line.x + line.width / 2;
		await page.mouse.click(middle, line.y + line.height / 2 + 17);
		await expect(size(page)).toHaveValue('50');
		const knob = await thumb.boundingBox();
		if (!knob) throw new Error('no knob');
		expect(Math.abs(knob.x + knob.width / 2 - middle)).toBeLessThan(2);
	});
});
