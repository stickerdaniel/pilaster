import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { DIST } from '../src/testing/dist.ts';
import { open, set, test as withDemo, type Demo } from './demo.ts';

const requested = set.bookings.filter(({ status }) => status === 'requested').slice(0, 2);
const bookings = { ...set, bookings: requested, repairs: [] };
const [{ id = '' } = {}] = requested;
const NAME = 'booking.ics';
const FILE = 'BEGIN:VCALENDAR';
const HERE = '/calendars/booking';

interface Storage {
	readonly asked: string[];
	readonly address: string;
	status: number;
}
const test = withDemo.extend<{ storage: Storage }>({
	storage: async ({ context, browserName }, use) => {
		if (browserName === 'chromium') await context.grantPermissions(['local-network-access']);
		const asked: string[] = [];
		const server = createServer(({ url = '' }, response) => {
			asked.push(url);
			if (storage.status !== 200)
				return response
					.writeHead(storage.status, { 'content-type': 'application/xml' })
					.end('<Error><Code>AccessDenied</Code></Error>');
			return response
				.writeHead(200, {
					'content-type': 'text/calendar',
					'content-disposition': `attachment; filename="${NAME}"`
				})
				.end(FILE);
		});
		await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
		const { port } = server.address() as AddressInfo;
		const storage = { asked, address: `http://127.0.0.1:${port}/of/booking`, status: 200 };
		await use(storage);
		server.closeAllConnections();
		server.close();
	}
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const messages = (page: Page) => page.locator('[data-slot=toast]');

const openWith = async (page: Page, demo: Demo, href: string) => {
	const saved: Array<Promise<readonly [string, string]>> = [];
	page.on('download', (download) =>
		saved.push(
			download
				.path()
				.then(async (path) => [download.suggestedFilename(), await readFile(path, 'utf8')])
		)
	);
	await page.addInitScript((href) => sessionStorage.setItem('href', href), href);
	await page.route(
		({ origin, pathname }) => origin === demo.url && !/^\/(api|assets)\//.test(pathname),
		(route) => route.fulfill({ path: join(DIST, 'e2e/downloads.html') })
	);
	await open(page, demo, { path: `/bookings/${id}` });
	return () => Promise.all(saved);
};

const confirm = async (page: Page) => {
	await button(page, 'Confirm').click();
	await button(page, 'Confirm booking').click();
};

for (const place of ['the server itself', 'a storage'] as const)
	test(`an answer that got lost opens its file of ${place} once, and a reload opens none`, async ({
		page,
		start,
		storage
	}) => {
		const isHere = place === 'the server itself';
		const demo = await start(bookings);
		const saved = await openWith(page, demo, isHere ? HERE : storage.address);
		const held = isHere ? await readFile(join(DIST, 'index.html'), 'utf8') : FILE;
		await Effect.runPromise(demo.dropReplyTo('ConfirmBooking'));
		await confirm(page);
		await expect.poll(() => saved()).toEqual([[NAME, held]]);
		const sent = demo.traffic
			.map(({ asked }) => asked)
			.filter((asked) => asked.includes('"tag":"ConfirmBooking"'));
		expect(sent).toHaveLength(2);
		expect(new Set(sent.map((body) => /"commandId":"([^"]+)"/.exec(body)?.[1])).size).toBe(1);
		await expect(button(page, 'Confirm')).toHaveCount(0);
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.waitForTimeout(500);
		expect(await saved()).toHaveLength(1);
		expect(storage.asked).toHaveLength(isHere ? 0 : 1);
		await expect(messages(page).filter({ hasText: 'could not be opened' })).toHaveCount(0);
	});

test('an address that gives no file says so, and the action counts', async ({
	page,
	start,
	storage
}) => {
	storage.status = 403;
	const demo = await start(bookings);
	const saved = await openWith(page, demo, storage.address);
	await confirm(page);
	await expect(messages(page).filter({ hasText: `${NAME} could not be opened` })).toContainText(
		'The address gave no file to save.'
	);
	await expect(button(page, 'Confirm')).toHaveCount(0);
	expect(await saved()).toEqual([]);
	const found = await Effect.runPromise(demo.client.BookingRecord({ bookingId: id }));
	expect(found?.status).toBe('confirmed');
});
