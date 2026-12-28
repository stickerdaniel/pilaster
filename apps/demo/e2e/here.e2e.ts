import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, test, type Demo } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [repair] = set.repairs.filter(({ archived }) => !archived) as [(typeof set.repairs)[number]];
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const [ADA, BEN] = ['1', '2'];
const TABS = 4;
const at = { resource: 'Repairs', id: repair.id };

const ways: ReadonlyArray<
	readonly [string, (list: Page, tabs: readonly Page[]) => Promise<unknown>]
> = [
	[
		'closes their tabs',
		(list) =>
			list.evaluate(() => {
				for (const tab of Reflect.get(window, 'tabs') as Window[]) tab.close();
			})
	],
	[
		'goes to another site in each tab',
		(_, tabs) => Promise.all(tabs.map((tab) => tab.goto('about:blank')))
	]
];

const readsNames = async (demo: Demo) => {
	const { here } = await Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(demo.clientOf(BEN), (ben) =>
				ben.PilasterPulse({ desk: null, here: { _tag: 'Reads', ...at } })
			)
		)
	);
	return here?.others;
};

for (const [does, act] of ways)
	test(`a person who ${does} is gone for the others at once`, async ({ page, start }) => {
		const demo = await start(few);
		const forms = () =>
			demo.traffic.filter(({ asked, answered }) => asked.includes('"_tag":"Edits"') && answered)
				.length;
		await open(page, demo, { path: '/repairs', person: ADA });
		await page.evaluate(() => Reflect.set(window, 'tabs', []));
		const tabs: Page[] = [];
		for (let count = 1; count <= TABS; count += 1) {
			const opened = page.waitForEvent('popup');
			await page.evaluate(
				(url) => void (Reflect.get(window, 'tabs') as unknown[]).push(window.open(url)),
				`${demo.url}/repairs/${repair.id}/edit`
			);
			tabs.push(await opened);
			await expect.poll(forms).toBe(count);
		}
		expect(await readsNames(demo)).toEqual([nameOf(ADA)]);
		await act(page, tabs);
		await expect.poll(() => readsNames(demo), { timeout: 5000 }).toEqual([]);
	});

const LONG = `Maximiliane ${'Featherstonehaugh-'.repeat(12)}Cholmondeley`;
const editors = set.persons.filter(({ id, role }) => id !== ADA && role === 'office').slice(0, 5);
const line = (page: Page | Locator, text: string | RegExp) =>
	page.getByRole('status').filter({ hasText: text });

const edit = (demo: Demo, people: ReadonlyArray<{ readonly id: string }>) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.forEach(people, ({ id }) =>
				Effect.flatMap(demo.clientOf(id), (client) =>
					client.PilasterPulse({
						desk: null,
						here: { _tag: 'Edits', tab: 'one', ...at, hidden: false }
					})
				)
			)
		)
	);

const tops = (parts: Locator) =>
	parts.evaluateAll((all) =>
		all.map((part) => {
			const { top, height } = part.getBoundingClientRect();
			return [top, height];
		})
	);

const loseLine = async (page: Page, demo: Demo, isLost: (load: number) => boolean) => {
	let loads = 0;
	await page.route(`${demo.url}/assets/*.js`, async (route) => {
		const response = await route.fetch();
		if (!(await response.text()).includes('You are editing this in another tab'))
			return route.fulfill({ response });
		loads += 1;
		return isLost(loads) ? route.abort() : route.fulfill({ response });
	});
	return () => loads;
};

test('the line comes at once when its code fails to load one time', async ({ page, start }) => {
	const demo = await start(few);
	const loads = await loseLine(page, demo, (load) => load === 1);
	await edit(demo, editors.slice(0, 1));
	await open(page, demo, { path: `/repairs/${repair.id}`, person: ADA });
	await expect.poll(loads).toBe(2);
	await expect(line(page, `${editors[0]?.name} is editing`)).toBeVisible({ timeout: 10_000 });
});

test('without the code of the line the form tries again after 30 seconds, and sends its last word', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const [other] = editors;
	let isLost = true;
	const loads = await loseLine(page, demo, () => isLost);
	await edit(demo, editors.slice(0, 1));
	await page.clock.install();
	await open(page, demo, { path: `/repairs/${repair.id}/edit`, person: ADA });
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Title')).toBeVisible();
	await expect.poll(loads).toBeGreaterThan(0);
	await page.clock.runFor(5_000);
	isLost = false;
	await page.clock.runFor(31_000);
	await expect(line(dialog, `${other?.name} is editing`)).toBeVisible();
	expect(await readsNames(demo)).toEqual([nameOf(ADA)]);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect.poll(() => readsNames(demo)).toEqual([]);
});

for (const width of [390, 768, 1440])
	test(`at ${width} px nothing on a record moves when one name or five come, and the words stay whole`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		await page.setViewportSize({ width, height: 844 });
		await edit(demo, editors.slice(0, 1));
		const { answer } = await open(page, demo, {
			path: `/repairs/${repair.id}`,
			person: ADA,
			held: ['PilasterPulse']
		});
		const parts = page.getByRole('main').locator('h1, h2, dt, dd, button');
		await expect(page.getByRole('heading', { level: 1, name: repair.title })).toBeVisible();
		await expect(line(page, 'editing')).toHaveCount(0);
		await page.evaluate(() => document.fonts.ready);
		const before = await tops(parts);
		expect(before.length).toBeGreaterThan(5);
		answer();
		const told = line(page, `${editors[0]?.name} is editing`);
		await expect(told).toBeVisible();
		expect(await tops(parts)).toEqual(before);
		await edit(demo, editors);
		await page.reload();
		const three = editors
			.map(({ name }) => name)
			.sort()
			.slice(0, 3);
		const five = line(page, 'others are editing');
		await expect(five).toHaveText(`${three.join(', ')} and 2 others are editing`);
		await expect.poll(() => tops(parts)).toEqual(before);
		await expect(five.getByText(/^ and 2 others are editing$/)).toBeInViewport({ ratio: 1 });
	});

for (const [width, shape] of [
	[1440, 'page'],
	[390, 'page'],
	[1440, 'panel'],
	[1440, 'dialog'],
	[390, 'dialog']
] as const)
	test(`at ${width} px a form that is set to a ${shape} keeps its place, and a long name leaves the words whole`, async ({
		page,
		start
	}) => {
		const long = editors[0]?.id ?? '';
		const demo = await start({
			...few,
			persons: set.persons.map((person) =>
				person.id === long ? { ...person, name: LONG } : person
			)
		});
		await page.setViewportSize({ width, height: 844 });
		await edit(demo, [{ id: long }]);
		const { answer } = await open(page, demo, {
			path: `/repairs/${repair.id}/edit`,
			person: ADA,
			held: ['PilasterPulse'],
			shape: shape === 'page' ? undefined : shape
		});
		const dialog = page.getByRole('dialog');
		const parts = dialog.locator('label, input, textarea');
		await expect(parts.first()).toBeVisible();
		await expect(line(page, 'editing')).toHaveCount(0);
		await expect(dialog.and(page.locator('[data-starting-style]'))).toHaveCount(0);
		await dialog.evaluate((node) =>
			Promise.all(node.getAnimations({ subtree: true }).map(({ finished }) => finished))
		);
		const before = await tops(parts);
		answer();
		const told = line(dialog, `${LONG} is editing`);
		await expect(told).toBeVisible();
		expect(await tops(parts)).toEqual(before);
		const name = told.getByTitle(LONG);
		const words = told.getByText(/^ is editing$/);
		const widths = await name.evaluate(({ scrollWidth, clientWidth }) => [
			scrollWidth,
			clientWidth
		]);
		expect(widths[0]).toBeGreaterThan(widths[1] ?? 0);
		await expect(words).toBeInViewport({ ratio: 1 });
	});
