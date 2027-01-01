import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { DIST } from '../src/testing/dist.ts';
import { open, set, test as withDemo, type Demo } from './demo.ts';

const requested = set.bookings.filter(({ status }) => status === 'requested').slice(0, 2);
const bookings = { ...set, bookings: requested, repairs: [], quotes: [] };
const [{ id = '' } = {}] = requested;
const NAME = 'booking.ics';
const FILE = 'BEGIN:VCALENDAR';
const HERE = '/api/calendars/booking';

const AWAY = '<script>top.location.href = "/away"</script>';

type Answer = (outgoing: ServerResponse) => unknown;
const file: Answer = (outgoing) =>
	outgoing
		.writeHead(200, {
			'content-type': 'text/calendar',
			'content-disposition': `attachment; filename="${NAME}"`
		})
		.end(FILE);
const says =
	(status: number, body: string): Answer =>
	(outgoing) =>
		outgoing.writeHead(status, { 'content-type': 'text/html' }).end(body);

interface Storage {
	readonly asked: string[];
	readonly address: string;
	answer: Answer;
}
const test = withDemo.extend<{ storage: Storage }>({
	storage: async ({ context, browserName }, use) => {
		if (browserName === 'chromium') await context.grantPermissions(['local-network-access']);
		const asked: string[] = [];
		const server = createServer(({ url = '' }, outgoing) => {
			asked.push(url);
			storage.answer(outgoing);
		});
		await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
		const { port } = server.address() as AddressInfo;
		const address = `http://127.0.0.1:${port}/of/booking`;
		const storage: Storage = { asked, address, answer: file };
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

const leadTo =
	({ address }: Storage): Answer =>
	(outgoing) =>
		outgoing.writeHead(302, { location: address }).end();

for (const place of [
	'the server itself',
	'a storage',
	'a storage that the server leads to'
] as const)
	test(`an answer that got lost opens its file of ${place} once, and a reload opens none`, async ({
		page,
		start,
		storage
	}) => {
		const demo = await start(bookings);
		const session = {
			name: 'session',
			value: 'of-ada',
			url: demo.url,
			sameSite: 'Strict'
		} as const;
		await page.context().addCookies([session]);
		demo.serve(HERE, ({ headers }, outgoing) => {
			if (headers.cookie !== 'session=of-ada') return says(401, 'Sign in')(outgoing);
			return place === 'the server itself' ? file(outgoing) : leadTo(storage)(outgoing);
		});
		const saved = await openWith(page, demo, place === 'a storage' ? storage.address : HERE);
		await Effect.runPromise(demo.dropReplyTo('ConfirmBooking'));
		await confirm(page);
		await expect.poll(() => saved()).toEqual([[NAME, FILE]]);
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
		expect(storage.asked).toHaveLength(place === 'the server itself' ? 0 : 1);
		await expect(messages(page).filter({ hasText: 'could not be opened' })).toHaveCount(0);
	});

const REFUSED = says(403, '<Error><Code>AccessDenied</Code></Error>');
for (const [name, { href, here, there = file }] of Object.entries<{
	readonly href?: string;
	readonly here?: (storage: Storage) => Answer;
	readonly there?: Answer;
}>({
	'of a storage that refuses': { there: REFUSED },
	'of the server that leads to a storage that refuses': { here: leadTo, there: REFUSED },
	'of the server that refuses': { here: () => REFUSED },
	'of a page that leads the panel away': { there: says(200, AWAY) },
	'that is empty': { href: '' },
	'of the panel itself': { href: `/bookings/${id}#file` },
	'that is no address': { href: 'no address' }
}))
	test(`an address ${name} says so, and the action counts`, async ({ page, start, storage }) => {
		storage.answer = there;
		const demo = await start(bookings);
		if (here) demo.serve(HERE, (_, outgoing) => here(storage)(outgoing));
		const saved = await openWith(page, demo, href ?? (here ? HERE : storage.address));
		await confirm(page);
		await expect(messages(page).filter({ hasText: `${NAME} could not be opened` })).toContainText(
			'The address gave no file to save.'
		);
		await expect(button(page, 'Confirm')).toHaveCount(0);
		await page.waitForTimeout(500);
		expect(page.url()).toBe(`${demo.url}/bookings/${id}`);
		expect(await saved()).toEqual([]);
		const found = await Effect.runPromise(demo.client.BookingRecord({ bookingId: id }));
		expect(found?.status).toBe('confirmed');
	});

test('a file without a name says so too when the browser gets no code to open it', async ({
	page,
	start,
	storage
}) => {
	const demo = await start(bookings);
	await page.addInitScript(() => sessionStorage.setItem('name', ''));
	const cut: string[] = [];
	await page.route('**/assets/frame-*.js', (route) => {
		cut.push(route.request().url());
		return route.abort();
	});
	await openWith(page, demo, storage.address);
	await confirm(page);
	await expect(messages(page).filter({ hasText: 'The file could not be opened' })).toBeVisible();
	expect(cut).not.toEqual([]);
	expect(storage.asked).toEqual([]);
});
