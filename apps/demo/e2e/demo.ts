import { join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { tokenOf } from '../src/acting.ts';
import { generateFixtures, threeBookings, type FixtureSet } from '../src/fixtures.ts';
import { startDemo } from '../src/testing/server.ts';

const ORIGIN = 'http://localhost';
const DIST = join(import.meta.dirname, '../dist');

export const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
export const three = threeBookings(set);

export type Demo = Effect.Success<ReturnType<typeof startDemo>>;

const serve = async (bookings: FixtureSet, use: (demo: Demo) => Promise<void>) => {
	const scope = Scope.makeUnsafe();
	await use(
		await Effect.runPromise(Effect.provideService(startDemo(bookings), Scope.Scope, scope))
	);
	await Effect.runPromise(Scope.close(scope, Exit.void));
};

export const open = async (
	page: Page,
	{ url }: Pick<Demo, 'url'>,
	options: {
		readonly path?: string;
		readonly held?: boolean | readonly string[];
		readonly person?: string;
		readonly live?: boolean;
	} = {}
) => {
	const person = options.person ?? '1';
	const session = JSON.stringify({ person, token: tokenOf(person, crypto.randomUUID()) });
	await page.addInitScript((session) => {
		if (sessionStorage.getItem('opened')) return;
		sessionStorage.setItem('opened', 'once');
		sessionStorage.setItem('session', session);
	}, session);
	const path = options.path ?? '/bookings';
	const gate = Promise.withResolvers<void>();
	if (options.live) {
		await page.goto(`${url}${path}`);
		return { answer: () => gate.resolve() };
	}
	const { held = false } = options;
	const waits = (body: string) =>
		typeof held === 'boolean' ? held : held.some((tag) => body.includes(`"tag":"${tag}"`));
	await page.route(`${ORIGIN}/**`, async (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname === '/api/') {
			const body = route.request().postData() ?? '';
			if (/"tag":"\w+\.watch"/.test(body)) return route.abort();
			if (waits(body)) await gate.promise;
			const response = await route.fetch({ url: `${url}/api/` }).catch(() => undefined);
			return response ? route.fulfill({ response }) : route.abort('connectionrefused');
		}
		return route.fulfill({
			path: join(DIST, pathname.startsWith('/assets/') ? pathname : 'index.html')
		});
	});
	await page.goto(`${ORIGIN}${path}`);
	return { answer: () => gate.resolve() };
};

export const firstFocus = (page: Page) =>
	expect(page.locator('[role=dialog] :focus')).toHaveCount(1);

export const write = async (field: Locator, text: string) => {
	await firstFocus(field.page());
	await field.fill(text);
};

export const test = base.extend<
	{ few: Demo; start: (bookings: FixtureSet) => Promise<Demo> },
	{ full: Demo }
>({
	page: async ({ page }, use) => {
		await use(page);
		await page.unrouteAll({ behavior: 'ignoreErrors' });
	},
	full: [({}, use) => serve(set, use), { scope: 'worker', timeout: 60_000 }],
	few: ({}, use) => serve(three, use),
	start: async ({}, use) => {
		const scope = Scope.makeUnsafe();
		await use((bookings) =>
			Effect.runPromise(Effect.provideService(startDemo(bookings), Scope.Scope, scope))
		);
		await Effect.runPromise(Scope.close(scope, Exit.void));
	}
});
