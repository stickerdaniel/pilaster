import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { open, test } from './demo.ts';

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000));
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const OPEN_REPAIRS = 'Open repairs';
const HELD = 'Bookings held, last 7 days';
const GAP = 24;

const edgesOf = (within: Locator) =>
	within.evaluateAll((parts) =>
		parts.flatMap((part) => {
			const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT, (node) =>
				node.parentElement?.closest('.sr-only, button [aria-hidden]')
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_ACCEPT
			);
			const text = walker.nextNode();
			if (!text) return [];
			const range = document.createRange();
			range.selectNodeContents(text);
			const { left, right } = range.getBoundingClientRect();
			return [{ left, right }];
		})
	);

const column = async (page: Page, title: string) => {
	const heads = await page.getByRole('columnheader').allTextContents();
	const at = heads.indexOf(title) + 1;
	expect(at, title).toBeGreaterThan(0);
	return {
		head: page.locator(`thead th:nth-child(${at})`),
		cells: page.locator(`tbody tr td:nth-child(${at})`),
		next: page.locator(`tbody tr td:nth-child(${at + 1})`)
	};
};

const expectOneEdge = async (
	{ head, cells }: Pick<Awaited<ReturnType<typeof column>>, 'head' | 'cells'>,
	side: 'left' | 'right'
) => {
	const [above] = await edgesOf(head);
	const below = await edgesOf(cells);
	expect(below.length).toBeGreaterThan(0);
	for (const edge of below) expect(Math.abs(edge[side] - (above?.[side] ?? 0))).toBeLessThan(1);
};

for (const viewport of [WIDE, PHONE])
	test(`numbers end below the end of their title at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		const demo = await start(set);
		const { settled } = await open(page, demo, { path: '/rooms' });
		await expect(page.getByText(/in 7 days, day by day:/).first()).toBeAttached();
		await settled();
		for (const title of ['Capacity', OPEN_REPAIRS, HELD])
			await expectOneEdge(await column(page, title), 'right');
		if (viewport === PHONE)
			expect(
				await page
					.getByRole('button', { name: 'Change "Capacity" row by row' })
					.evaluate(
						(pencil) =>
							pencil.getBoundingClientRect().left -
							(pencil.closest('th')?.getBoundingClientRect().left ?? 0)
					)
			).toBeGreaterThanOrEqual(0);
		for (const title of ['Name', 'Type']) await expectOneEdge(await column(page, title), 'left');

		await page.goto(`${demo.url}/repairs`);
		await expect(page.locator('tbody [data-row-link]').first()).toBeVisible();
		const cost = await column(page, 'Cost in coins');
		await expect(cost.cells.filter({ hasText: /^-$/ }).first()).toBeAttached();
		await expect(cost.cells.filter({ hasText: /\d/ }).first()).toBeAttached();
		await expectOneEdge(cost, 'right');
		const asked = page.waitForRequest((request) =>
			Boolean(request.postData()?.includes('"tag":"RepairPage"'))
		);
		await cost.head.getByRole('button', { name: 'Cost in coins', exact: true }).click();
		await expect(cost.head).not.toHaveAttribute('aria-sort', 'none');
		await asked;
		await settled();
		await expectOneEdge(cost, 'right');
	});

test('a text beside a number keeps its distance, also while the rows load', async ({
	page,
	start
}) => {
	await page.setViewportSize(WIDE);
	const demo = await start(set);
	const { answer } = await open(page, demo, { path: '/repairs', held: ['RepairPage'] });
	await expect(page.locator('tbody [data-slot=skeleton]').first()).toBeVisible();
	const { head, cells, next } = await column(page, 'Cost in coins');
	const [title] = await edgesOf(head);
	const bar = await cells.first().locator('[data-slot=skeleton]').boundingBox();
	expect(Math.abs((bar?.x ?? 0) + (bar?.width ?? 0) - (title?.right ?? 0))).toBeLessThan(1);

	answer();
	await expect(next.filter({ hasText: /\w/ }).first()).toBeVisible();
	const beside = (await edgesOf(next)).map(({ left }) => left);
	const ends = (await edgesOf(cells)).map(({ right }) => right);
	expect(Math.min(...beside) - Math.max(...ends)).toBeGreaterThan(GAP - 1);
});

test('a number keeps its place below the pointer and while a person changes it', async ({
	page,
	start
}) => {
	await page.setViewportSize(WIDE);
	const { settled } = await open(page, await start(set), { path: '/repairs' });
	await settled();
	const { cells, next } = await column(page, 'Cost in coins');
	const cell = cells.filter({ hasText: /\d/ }).first();
	const number = await cell.textContent();
	const [before] = await edgesOf(cell);
	await cell.hover();
	await expect(cell.getByRole('button')).toBeVisible();
	expect(await edgesOf(cell)).toEqual([before]);
	const beside = Math.min(...(await edgesOf(next)).map(({ left }) => left));
	const frame = await cell.locator('> div').boundingBox();
	expect(beside - (frame?.x ?? 0) - (frame?.width ?? 0)).toBeGreaterThan(GAP - 9);
	const pencil = await cell.getByRole('button').boundingBox();
	expect((pencil?.x ?? 0) + (pencil?.width ?? 0)).toBeLessThanOrEqual(before?.left ?? 0);

	await cell.getByRole('button').click();
	const input = page.locator('[data-cell-value] input');
	await expect(input).toHaveValue(number?.replaceAll(',', '') ?? '');
	const endOfInput = () =>
		input.evaluate((node) => {
			const { paddingRight, borderRightWidth, textAlign } = getComputedStyle(node);
			const right = node.getBoundingClientRect().right;
			return {
				textAlign,
				edge: right,
				x: right - parseFloat(paddingRight) - parseFloat(borderRightWidth)
			};
		});
	const end = await endOfInput();
	expect(end.textAlign).toBe('right');
	expect(beside - end.edge).toBeGreaterThan(GAP - 9);
	expect(Math.abs(end.x - (before?.right ?? 0))).toBeLessThan(1);

	await input.fill('-5');
	await page.keyboard.press('Enter');
	const note = page.getByRole('group', { name: 'Not saved' });
	await expect(note).toBeVisible();
	expect(await endOfInput()).toEqual(end);
	const mark = await page.locator('[data-cell-value] > svg').boundingBox();
	expect((mark?.x ?? 0) + (mark?.width ?? 0)).toBeLessThan(before?.left ?? 0);
	const lines = await edgesOf(note.locator('p'));
	expect(lines.length).toBe(2);
	expect(new Set(lines.map(({ left }) => Math.round(left))).size).toBe(1);
});

test('numbers of the parts of a record and of its short lists end below their titles', async ({
	page,
	start
}) => {
	await page.setViewportSize(WIDE);
	const part = set.parts.find(({ sizes, archived }) => !archived && sizes.length > 1);
	const demo = await start(set);
	const { settled } = await open(page, demo, { path: `/parts/${part?.id}` });
	await settled();
	const sizes = page.getByRole('region', { name: 'Sizes' });
	const heads = await sizes.getByRole('columnheader').allTextContents();
	const at = heads.indexOf('Pieces per pack') + 1;
	await expectOneEdge(
		{
			head: sizes.locator(`th:nth-child(${at})`),
			cells: sizes.locator(`td:nth-child(${at})`)
		},
		'right'
	);

	const roomId = set.repairs.find(({ cost, archived }) => cost !== null && !archived)?.roomId;
	await page.goto(`${demo.url}/rooms/${roomId}`);
	const list = page.getByRole('region', { name: 'Repairs' });
	await expect(list.locator('tbody [data-row-link]').first()).toBeVisible();
	await settled();
	const titles = await list.getByRole('columnheader').allTextContents();
	const cost = titles.indexOf('Cost in coins') + 1;
	await expectOneEdge(
		{
			head: list.locator(`th:nth-child(${cost})`),
			cells: list.locator(`td:nth-child(${cost})`)
		},
		'right'
	);
});
