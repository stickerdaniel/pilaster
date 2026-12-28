import { open as openFile, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { tabTo } from './demo.ts';
import { openByClick } from './picker.ts';

const TYPES: Readonly<Record<string, string>> = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.woff2': 'font/woff2'
};
const MB = 1_000_000;

type Answer = (request: IncomingMessage, response: ServerResponse) => void;
interface Put {
	readonly name: string;
	readonly type: string | undefined;
	readonly once: string | undefined;
	bytes: number;
	state: 'open' | 'whole' | 'cut';
}

const takesAll: Answer = (request, response) => {
	request.on('end', () => response.writeHead(200).end());
	request.resume();
};
const says =
	(status: number): Answer =>
	(request, response) => {
		request.on('end', () => response.writeHead(status).end());
		request.resume();
	};

const slowly: Answer = (request, response) => {
	request.on('data', () => {
		request.pause();
		setTimeout(() => request.resume(), 25);
	});
	request.on('end', () => response.writeHead(200).end());
};

const startStorage = async () => {
	const puts: Put[] = [];
	const answers = new Map<string, Answer>();
	const server = createServer((request, response) => {
		const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
		if (pathname === '/allow') {
			const name = encodeURIComponent(searchParams.get('name') ?? '');
			return response.end(`/put/${crypto.randomUUID()}/${name}`);
		}
		if (request.method === 'PUT') {
			const name = decodeURIComponent(pathname.split('/')[3] ?? '');
			const put: Put = {
				name,
				type: request.headers['content-type'],
				once: request.headers['if-none-match'],
				bytes: 0,
				state: 'open'
			};
			puts.push(put);
			request.on('data', (part: Buffer) => (put.bytes += part.length));
			request.on('end', () => (put.state = 'whole'));
			request.on('error', () => undefined);
			request.on('close', () => {
				if (put.state === 'open') put.state = 'cut';
			});
			return (answers.get(name) ?? takesAll)(request, response);
		}
		const file = pathname.startsWith('/assets/') ? pathname : 'e2e/files.html';
		return void readFile(join(DIST, file)).then(
			(body) =>
				response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(body),
			() => response.writeHead(404).end()
		);
	});
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		puts,
		answers,
		close: async () => {
			server.closeAllConnections();
			await new Promise((closed) => server.close(closed));
		}
	};
};
type Storage = Awaited<ReturnType<typeof startStorage>>;

const test = base.extend<{ storage: Storage }>({
	storage: async ({ page, browserName }, use) => {
		const storage = await startStorage();
		if (browserName === 'webkit') await page.addInitScript(openByClick);
		await page.goto(storage.url);
		await expect(page.getByRole('group', { name: 'Gallery' })).toBeVisible();
		await use(storage);
		await storage.close();
	}
});

const field = (page: Page, name: string) => page.getByRole('group', { name });
const rows = (at: Locator) => at.getByRole('listitem');
const rowOf = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const bar = (row: Locator) => row.getByRole('progressbar');
const percentOf = async (row: Locator) => Number(await bar(row).getAttribute('aria-valuenow'));

interface Sample {
	readonly name: string;
	readonly type?: string;
	readonly size?: number;
	readonly picture?: string;
}

const transferOf = (page: Page, samples: readonly Sample[]) =>
	page.evaluateHandle(async (samples) => {
		const transfer = new DataTransfer();
		for (const { name, type = 'image/png', size, picture } of samples) {
			let body: BlobPart = new Uint8Array(size ?? 1000);
			if (picture) {
				const canvas = document.createElement('canvas');
				canvas.width = 300;
				canvas.height = 200;
				const pen = canvas.getContext('2d');
				if (pen) {
					pen.fillStyle = picture;
					pen.fillRect(0, 0, 300, 200);
				}
				body = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob ?? new Blob())));
			}
			transfer.items.add(new File([body], name, { type }));
		}
		return transfer;
	}, samples);

const drag = async (
	page: Page,
	target: Locator,
	samples: readonly Sample[],
	...steps: readonly string[]
) => {
	const dataTransfer = await transferOf(page, samples);
	for (const step of steps) await target.dispatchEvent(step, { dataTransfer });
};
const drop = (page: Page, target: Locator, samples: readonly Sample[]) =>
	drag(page, target, samples, 'dragenter', 'dragover', 'drop');

const paste = async (page: Page, samples: readonly Sample[], text = '') => {
	const clipboard = await transferOf(page, samples);
	return page.evaluate(
		([clipboard, text]) => {
			if (text) clipboard.setData('text/plain', text);
			const event = new ClipboardEvent('paste', {
				bubbles: true,
				cancelable: true,
				clipboardData: clipboard
			});
			return !(document.activeElement ?? document.body).dispatchEvent(event);
		},
		[clipboard, text] as const
	);
};

const pngs = (...names: readonly string[]) =>
	names.map((name) => ({ name, mimeType: 'image/png', buffer: Buffer.alloc(1000) }));

const sparse = async (path: string, size: number) => {
	const file = await openFile(path, 'w');
	await file.truncate(size);
	await file.close();
	return path;
};

test('the keyboard alone adds files in the order in which a person chose them', async ({
	page,
	storage
}) => {
	const gallery = field(page, 'Gallery');
	const choose = gallery.getByRole('button', { name: 'Choose pictures' });
	await expect(choose).toHaveAccessibleDescription(
		'Up to 12 pictures. JPG, PNG or WebP, up to 50 MB each. Drop or paste them here.'
	);
	await tabTo(choose);
	const [first] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.keyboard.press('Enter')
	]);
	expect(first.isMultiple()).toBe(true);
	await first.setFiles(pngs('c.png', 'a.png', 'b.png'));
	await expect(rows(gallery)).toHaveText([/^c\.png/, /^a\.png/, /^b\.png/]);
	const add = gallery.getByRole('button', { name: 'Add pictures' });
	await tabTo(add);
	const [second] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.keyboard.press('Space')
	]);
	await second.setFiles(pngs('0.png'));
	await expect(rows(gallery)).toHaveText([/^c\.png/, /^a\.png/, /^b\.png/, /^0\.png/]);
	await expect(gallery.getByRole('button', { name: /^Download/ })).toHaveCount(4);
	expect(storage.puts.map(({ name, type, once }) => [name, type, once]).sort()).toEqual(
		['0.png', 'a.png', 'b.png', 'c.png'].map((name) => [name, 'image/png', '*'])
	);
});

test('a person drops files and pastes them', async ({ page, storage }) => {
	const gallery = field(page, 'Gallery');
	await drop(page, gallery, [{ name: 'z.png' }, { name: 'm.png' }]);
	await expect(rows(gallery)).toHaveText([/^z\.png/, /^m\.png/]);

	const about = page.getByRole('textbox', { name: 'Description of z.png' });
	await about.focus();
	expect(await paste(page, [{ name: 'image.png' }], 'Sales in May')).toBe(false);
	expect(await paste(page, [{ name: 'holiday.png' }], 'holiday.png')).toBe(true);
	await expect(rows(gallery)).toHaveText([/^z\.png/, /^m\.png/, /^holiday\.png/]);

	const manual = field(page, 'Manual');
	await manual.getByText('PDF, up to 50 MB.').click();
	expect(await paste(page, [{ name: 'manual.pdf', type: 'application/pdf' }])).toBe(true);
	await expect(rows(manual)).toHaveText([/^manual\.pdf/]);
	await expect(manual.getByRole('button', { name: 'Download manual.pdf' })).toBeVisible();
	await drop(page, manual, [{ name: 'newer.pdf', type: 'application/pdf' }]);
	await expect(rows(manual)).toHaveText([/^newer\.pdf/]);
	await expect.poll(() => storage.puts.length).toBe(5);
});

test('a picture from the clipboard of the system arrives', async ({
	page,
	storage,
	browserName,
	context
}) => {
	test.skip(browserName !== 'chromium', 'only Chromium lets a test write a picture there');
	await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: storage.url });
	await page.evaluate(async () => {
		const canvas = document.createElement('canvas');
		canvas.getContext('2d')?.fillRect(0, 0, 9, 9);
		const picture = await new Promise<Blob>((done) =>
			canvas.toBlob((blob) => done(blob ?? new Blob()))
		);
		await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
	});
	const gallery = field(page, 'Gallery');
	await gallery.getByRole('button', { name: 'Choose pictures' }).focus();
	await page.keyboard.press('ControlOrMeta+V');
	await expect(gallery.getByRole('button', { name: 'Download image.png' })).toBeVisible();
	expect(storage.puts.map(({ type }) => type)).toEqual(['image/png']);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a finger chooses pictures and takes a photo', async ({ page, storage }) => {
		const gallery = field(page, 'Gallery');
		const [library] = await Promise.all([
			page.waitForEvent('filechooser'),
			gallery.getByRole('button', { name: 'Choose pictures' }).tap()
		]);
		expect(await library.element().getAttribute('capture')).toBeNull();
		await library.setFiles(pngs('b.png', 'a.png'));
		const [camera] = await Promise.all([
			page.waitForEvent('filechooser'),
			gallery.getByRole('button', { name: 'Take photo' }).tap()
		]);
		expect(await camera.element().getAttribute('capture')).toBe('environment');
		await camera.setFiles(pngs('photo.png'));
		await expect(rows(gallery)).toHaveText([/^b\.png/, /^a\.png/, /^photo\.png/]);
		await expect(field(page, 'Manual').getByRole('button')).toHaveText(['Choose document']);
		await expect.poll(() => storage.puts.length).toBe(3);
	});
});

test('a wrong type and one byte too much are refused with the limit', async ({ page, storage }) => {
	const gallery = field(page, 'Gallery');
	await drop(page, gallery, [
		{ name: 'plan.pdf', type: 'application/pdf' },
		{ name: 'huge.png', size: 62 * MB },
		{ name: 'over.png', size: 50 * MB + 1 },
		{ name: 'fits.png', size: 50 * MB }
	]);
	await expect(rowOf(page, 'plan.pdf').getByRole('alert')).toHaveText(
		'plan.pdf: It is no JPG, PNG or WebP.'
	);
	await expect(rowOf(page, 'huge.png').getByRole('alert')).toHaveText(
		'huge.png: It has 62 MB, the limit is 50 MB.'
	);
	await expect(rowOf(page, 'over.png').getByRole('alert')).toHaveText(
		'over.png: It has 50,000,001 bytes, the limit is 50,000,000 bytes.'
	);
	await expect(gallery.getByRole('button', { name: 'Download fits.png' })).toBeVisible();
	expect(storage.puts.map(({ name, bytes }) => [name, bytes])).toEqual([['fits.png', 50 * MB]]);

	await page.getByRole('button', { name: 'Dismiss plan.pdf' }).click();
	await expect(rowOf(page, 'plan.pdf')).toHaveCount(0);

	const manual = field(page, 'Manual');
	const pdf = (name: string) => ({ name, type: 'application/pdf' });
	await drop(page, manual, [pdf('one.pdf'), pdf('two.pdf')]);
	await expect(rows(manual).getByRole('alert')).toHaveText([
		'one.pdf: Only one file fits here.',
		'two.pdf: Only one file fits here.'
	]);
	await expect(manual.getByRole('button', { name: 'Add document' })).toBeVisible();
});

test('twelve files go three at a time, and the thirteenth is refused', async ({
	page,
	storage
}) => {
	const names = Array.from({ length: 13 }, (_, index) => `${String(20 - index)}.png`);
	const held: Array<() => void> = [];
	for (const name of names)
		storage.answers.set(name, (request, response) => {
			request.resume();
			held.push(() => response.writeHead(200).end());
		});
	const gallery = field(page, 'Gallery');
	await drop(
		page,
		gallery,
		names.map((name) => ({ name }))
	);
	await expect(rows(gallery)).toHaveText(names.map((name) => new RegExp(`^${name}`)));
	await expect(rowOf(page, '8.png').getByRole('alert')).toHaveText(
		'8.png: Only 12 files fit here.'
	);
	const waiting = rows(gallery).filter({ hasText: 'Waiting' });
	await expect.poll(() => held.length).toBe(3);
	await expect(waiting).toHaveCount(9);
	expect(await percentOf(waiting.last())).toBe(0);
	await gallery.getByRole('button', { name: 'Cancel 17.png' }).click();
	await expect(waiting).toHaveCount(8);
	for (let done = 0; done < 11; done += 1) {
		await expect.poll(() => held.length).toBe(Math.min(11, done + 3));
		held[done]?.();
	}
	await expect(gallery.getByRole('button', { name: /^Download/ })).toHaveCount(11);
	const sent = storage.puts.map(({ name }) => name);
	expect(sent.slice(0, 3).sort()).toEqual(['18.png', '19.png', '20.png']);
	expect(sent.sort()).toEqual(names.filter((name) => name !== '17.png' && name !== '8.png').sort());
});

test('the bar moves with the bytes and is full with the answer', async ({
	page,
	storage
}, info) => {
	const half = Promise.withResolvers<void>();
	const rest = Promise.withResolvers<void>();
	const answered = Promise.withResolvers<void>();
	storage.answers.set('long.pdf', (request, response) => {
		let bytes = 0;
		request.on('data', (part: Buffer) => {
			bytes += part.length;
			if (bytes < 20 * MB || bytes - part.length >= 20 * MB) return;
			request.pause();
			half.resolve();
			void rest.promise.then(() => request.resume());
		});
		request.on('end', () => void answered.promise.then(() => response.writeHead(200).end()));
	});
	const manual = field(page, 'Manual');
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		manual.getByRole('button', { name: 'Choose document' }).click()
	]);
	await chooser.setFiles(await sparse(info.outputPath('long.pdf'), 40 * MB));
	const row = rowOf(page, 'long.pdf');
	await half.promise;
	await expect.poll(() => percentOf(row)).toBeGreaterThanOrEqual(50);
	const paused = await percentOf(row);
	expect(paused).toBeLessThan(90);
	await expect(row).toContainText(/\d+ %, [\d.]+ of 40 MB/);
	rest.resolve();
	await expect.poll(() => percentOf(row)).toBe(99);
	await expect.poll(() => storage.puts[0]?.state).toBe('whole');
	expect(await percentOf(row)).toBe(99);
	answered.resolve();
	await expect(row.getByRole('button', { name: 'Download long.pdf' })).toBeVisible();
	await expect(row).toContainText('40 MB');
	await expect(bar(row)).toHaveCount(0);
});

test('a lost connection says so, and another try arrives', async ({ page, storage }) => {
	storage.answers.set('trip.png', (request) => {
		request.once('data', () => request.destroy());
	});
	const gallery = field(page, 'Gallery');
	await drop(page, gallery, [{ name: 'trip.png', size: 20 * MB }]);
	const row = rowOf(page, 'trip.png');
	await expect(row.getByRole('alert')).toHaveText('trip.png: The connection was lost.');
	await expect(row).toContainText(/Failed at \d+ %/);
	storage.answers.delete('trip.png');
	await row.getByRole('button', { name: 'Try again: trip.png' }).click();
	await expect(row.getByRole('button', { name: 'Download trip.png' })).toBeVisible();
	expect([...new Set(storage.puts.map(({ state }) => state))]).toEqual(['cut', 'whole']);
	expect(storage.puts.filter(({ state }) => state === 'whole')).toHaveLength(1);
});

test('each answer of the storage has a sentence', async ({ page, storage }) => {
	const papers = field(page, 'Papers');
	const sentences = {
		403: 'The storage refused the file.',
		408: 'The upload took too long.',
		412: 'The storage has a file in this place already.',
		500: 'The storage has a problem.'
	};
	for (const [status, sentence] of Object.entries(sentences)) {
		const name = `${status}.step`;
		storage.answers.set(name, says(Number(status)));
		await drop(page, papers, [{ name, type: '' }]);
		await expect(rowOf(page, name).getByRole('alert')).toHaveText(`${name}: ${sentence}`);
	}
	expect(new Set(storage.puts.map(({ type }) => type))).toEqual(
		new Set(['application/octet-stream'])
	);
});

test('a file that is gone from the disk asks for another choice', async ({
	page,
	storage
}, info) => {
	storage.answers.set('gone.pdf', says(403));
	const path = await sparse(info.outputPath('gone.pdf'), 1000);
	const manual = field(page, 'Manual');
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		manual.getByRole('button', { name: 'Choose document' }).click()
	]);
	await chooser.setFiles(path);
	const row = rowOf(page, 'gone.pdf');
	await expect(row.getByRole('alert')).toContainText('refused');
	await rm(path);
	await row.getByRole('button', { name: 'Try again: gone.pdf' }).click();
	await expect(row.getByRole('alert')).toHaveText(
		'gone.pdf: The file could not be read. Choose it again.'
	);
});

test('a canceled upload and a page that a person leaves end the request', async ({
	page,
	storage
}) => {
	for (const name of ['one.png', 'two.png']) storage.answers.set(name, slowly);
	const gallery = field(page, 'Gallery');
	await drop(page, gallery, [
		{ name: 'one.png', size: 40 * MB },
		{ name: 'two.png', size: 40 * MB }
	]);
	await expect.poll(() => storage.puts.length).toBe(2);
	const states = () => Object.fromEntries(storage.puts.map(({ name, state }) => [name, state]));
	expect(states()).toEqual({ 'one.png': 'open', 'two.png': 'open' });
	await page.getByRole('button', { name: 'Cancel one.png' }).click();
	await expect(rowOf(page, 'one.png')).toHaveCount(0);
	await expect.poll(states).toEqual({ 'one.png': 'cut', 'two.png': 'open' });
	await page.getByRole('button', { name: 'Leave the page' }).click();
	await expect(page.getByText('Another page')).toBeVisible();
	await expect.poll(states).toEqual({ 'one.png': 'cut', 'two.png': 'cut' });
});

test('each field that takes a dragged file lights up', async ({ page, storage }) => {
	const [gallery, manual, papers] = ['Gallery', 'Manual', 'Papers'].map((name) =>
		field(page, name)
	) as [Locator, Locator, Locator];
	const ringOf = (at: Locator) => at.evaluate((node) => getComputedStyle(node).boxShadow);
	const idle = await ringOf(manual);
	const heading = page.getByRole('button', { name: 'Leave the page' });
	const picture = [{ name: 'a.png' }];

	await drag(page, heading, picture, 'dragenter', 'dragover');
	await expect(manual).toContainText('Takes PDF files only');
	expect(await ringOf(manual)).toBe(idle);
	expect(await ringOf(gallery)).not.toBe(idle);
	expect(await ringOf(papers)).toBe(await ringOf(gallery));
	await expect(gallery).toContainText('JPG, PNG or WebP');

	await drag(page, gallery, picture, 'dragenter', 'dragover');
	await expect(gallery).toContainText('Drop to add it to the gallery');
	expect(await ringOf(papers)).not.toBe(idle);

	const [left] = [await transferOf(page, picture)];
	await gallery.dispatchEvent('dragleave', { dataTransfer: left });
	await expect(manual).toContainText('PDF, up to 50 MB.');
	expect(await ringOf(gallery)).toBe(idle);
	expect(storage.puts).toEqual([]);
});

test('a file that misses the field leaves the page as it is', async ({ page, storage }) => {
	const missed = await transferOf(page, [{ name: 'a.png' }]);
	const main = page.getByRole('main');
	const isAllowed = (step: string) =>
		main.evaluate(
			(node, [step, dataTransfer]) =>
				node.dispatchEvent(new DragEvent(step, { bubbles: true, cancelable: true, dataTransfer })),
			[step, missed] as const
		);
	expect(await isAllowed('dragover')).toBe(false);
	expect(storage.puts).toEqual([]);
});

test('a row shows a small picture in a place that it kept, and none of an SVG', async ({
	page,
	storage
}) => {
	const held: Array<() => void> = [];
	storage.answers.set('red.png', (request, response) => {
		request.resume();
		held.push(() => response.writeHead(200).end());
	});
	const papers = field(page, 'Papers');
	const gallery = field(page, 'Gallery');
	await drop(page, gallery, [{ name: 'red.png', picture: 'rgb(255, 0, 0)' }]);
	const row = rowOf(page, 'red.png');
	const placeOf = () =>
		row
			.locator('span', { has: page.locator('canvas') })
			.first()
			.boundingBox();
	const before = await placeOf();
	const canvas = row.locator('canvas');
	await expect(canvas).toBeVisible();
	expect(
		await canvas.evaluate((node: HTMLCanvasElement) =>
			[...(node.getContext('2d')?.getImageData(80, 80, 1, 1).data ?? [])].slice(0, 3)
		)
	).toEqual([255, 0, 0]);
	expect(await placeOf()).toEqual(before);
	expect(before).toMatchObject({ width: 56, height: 56 });
	held[0]?.();
	await expect(row.getByRole('button', { name: 'Download red.png' })).toBeVisible();

	await drop(page, papers, [{ name: 'logo.svg', type: 'image/svg+xml' }]);
	const drawing = rowOf(page, 'logo.svg');
	await expect(drawing.getByRole('button', { name: 'Download logo.svg' })).toBeVisible();
	await expect(drawing.locator('canvas, img')).toHaveCount(0);
	await expect(drawing.locator('svg').first()).toBeVisible();
});

test('a removal can be undone', async ({ page, storage }) => {
	await drop(page, field(page, 'Gallery'), [{ name: 'a.png' }]);
	const row = rowOf(page, 'a.png');
	await row.getByRole('button', { name: 'Remove a.png' }).click();
	await expect(row).toContainText('Removed on save');
	await row.getByRole('button', { name: 'Undo: a.png' }).click();
	await expect(row.getByRole('button', { name: 'Remove a.png' })).toBeVisible();
	expect(storage.puts).toHaveLength(1);
});

for (const width of [1440, 390])
	test(`each state stands within ${width} px`, async ({ page, storage }) => {
		await page.setViewportSize({ width, height: 900 });
		await page.goto(`${storage.url}/?states`);
		const all = page.locator('[data-slot=file-row]');
		await expect(all).toHaveCount(14);
		expect(
			new Set(await all.evaluateAll((rows) => rows.map((row) => row.dataset['state'])))
		).toEqual(new Set(['there', 'sending', 'waiting', 'failed', 'refused', 'removed']));
		await expect(page.locator('canvas:visible')).toHaveCount(6);
		expect(
			await page.evaluate(
				({ scrollWidth, clientWidth }) => scrollWidth - clientWidth,
				await page.evaluateHandle(() => document.documentElement)
			)
		).toBe(0);
		const over = await all.evaluateAll((rows) =>
			rows
				.flatMap((row) => [row, ...row.querySelectorAll('div')])
				.filter((node) => node.scrollWidth > node.clientWidth + 1)
				.map((node) => node.textContent)
		);
		expect(over).toEqual([]);
		if (width === 1440) return;
		const heights = await page
			.getByRole('main')
			.getByRole('button')
			.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().height));
		expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);
	});
