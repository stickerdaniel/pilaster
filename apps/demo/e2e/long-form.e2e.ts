import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, open, openBoard, placesIn, set, test, visit } from './demo.ts';

const few = { ...set, bookings: [], repairs: [] };
const [studio] = set.rooms;
if (!studio) throw new Error('no room');
const PAGE = `/rooms/${studio.id}`;
const EDIT = `${PAGE}/edit`;
const SHORTEST = 'The shortest booking cannot be longer than the longest one.';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog', { name: `Edit ${studio.name}` });
const row = (page: Page) => page.getByRole('navigation', { name: 'Groups' });
const link = (page: Page, name: string) => row(page).getByRole('link', { name });
const group = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const saved = (page: Page) => page.getByText('All changes saved');
const offset = (page: Page) => form(page).evaluate((element) => element.scrollTop);
const boxOf = async (locator: Locator) => {
	const box = await locator.boundingBox();
	if (!box) throw new Error('not on the page');
	return box;
};
const isBelowTheRow = async (page: Page, name: string) => {
	const [bar, box] = [await boxOf(page.locator('[data-slot=bar]')), await boxOf(group(page, name))];
	const gap = box.y - bar.y - bar.height;
	return gap > -2 && gap < 60;
};
const ready = async (page: Page) => {
	await firstFocus(page);
	await expect(page.getByRole('toolbar')).toHaveCount(4);
};

test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
])
	test.describe(`at ${viewport.width} px`, () => {
		test.use({ viewport });

		test('a click on a group shows it below the row, with the focus in its first input', async ({
			page,
			start
		}) => {
			await open(page, await start(few), { path: EDIT });
			await ready(page);
			await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
			await expect(link(page, 'Details')).toHaveAttribute('aria-current', 'true');
			for (const [name, first] of [
				['Booking rules', page.getByRole('checkbox', { name: 'Bookable by members' })],
				['Texts', page.getByLabel('Title (English)')],
				['Details', page.getByLabel('Name')]
			] as const) {
				await link(page, name).click();
				await expect(first).toBeFocused();
				await expect(first).toBeInViewport({ ratio: 1 });
				expect(await isBelowTheRow(page, name)).toBe(true);
				await expect(row(page).locator('[aria-current]')).toHaveText(name);
			}
			await page.mouse.move(viewport.width / 2, 500);
			await page.mouse.wheel(0, 10_000);
			await expect(link(page, 'Booking rules')).toHaveAttribute('aria-current', 'true');
		});

		test('the address of a group opens the form and the page there', async ({ page, start }) => {
			await open(page, await start(few), { path: `${EDIT}#booking-rules` });
			await ready(page);
			await expect(page.getByRole('checkbox', { name: 'Bookable by members' })).toBeFocused();
			expect(await isBelowTheRow(page, 'Booking rules')).toBe(true);
			await page.evaluate(() => (location.hash = 'texts'));
			await expect(page.getByLabel('Title (English)')).toBeFocused();
			expect(await isBelowTheRow(page, 'Texts')).toBe(true);
			await visit(page, `${PAGE}#booking-rules`);
			const heading = page.getByRole('heading', { name: 'Booking rules' });
			await expect(heading).toBeFocused();
			await expect(heading).toBeInViewport({ ratio: 1 });
			await page.getByRole('link', { name: 'Texts', exact: true }).click();
			await expect(page.getByRole('heading', { name: 'Texts' })).toBeFocused();
			await expect(page).toHaveURL(new RegExp(`${PAGE}#texts$`));
		});

		test('save and keep editing twice leaves the scroll, the focus and the caret', async ({
			page,
			start
		}) => {
			const demo = await start(few);
			await open(page, demo, { path: PAGE });
			if (viewport.width === 390) {
				await button(page, 'More actions').click();
				await page.getByRole('menuitem', { name: 'Edit' }).click();
			} else await button(page, 'Edit').click();
			await ready(page);
			const equipment = page.getByRole('textbox', { name: 'Equipment (English, optional)' });
			await equipment.click();
			await page.keyboard.press('ControlOrMeta+Home');
			const places = async () => [
				await offset(page),
				(await boxOf(equipment)).y,
				(await boxOf(group(page, 'Booking rules'))).y
			];
			const keep = button(page, 'Save and keep editing');
			for (const [text, save] of [
				[
					'One ',
					async () => {
						const { x, y, width, height } = await boxOf(keep);
						await page.mouse.click(x + width / 2, y + height / 2);
					}
				],
				['two ', () => page.keyboard.press('ControlOrMeta+s')],
				['three ', () => page.keyboard.press('ControlOrMeta+s')]
			] as const) {
				await page.keyboard.type(text);
				await expect(page.getByText('1 unsaved change')).toBeVisible();
				const before = await places();
				expect(before[0]).toBeGreaterThan(0);
				await save();
				await expect(saved(page)).toBeVisible();
				expect(await places()).toEqual(before);
				await expect(equipment).toBeFocused();
			}
			const stored = await Effect.runPromise(demo.client.RoomDetails({ id: studio.id }));
			expect(stored?.record.equipment?.en).toContain('One two three ');
			await button(page, 'Cancel').click();
			await expect(form(page)).toHaveCount(0);
			const opener =
				viewport.width === 390 ? page.getByRole('heading', { level: 1 }) : button(page, 'Edit');
			await expect(opener).toBeFocused();
		});

		test('what a person types at once into a form opened at a group is saved', async ({
			page,
			start
		}) => {
			const demo = await start(few);
			await page.addInitScript(() => {
				const native = window.requestAnimationFrame.bind(window);
				const held: FrameRequestCallback[] = [];
				let holds = false;
				addEventListener('focusin', ({ target }) => {
					if (target instanceof Element && target.closest('[role=dialog]')) holds = true;
				});
				window.requestAnimationFrame = (draw) =>
					native((time) => (holds ? held.push(draw) : draw(time)));
				Object.assign(window, {
					drawHeld: () => {
						window.requestAnimationFrame = native;
						for (const draw of held) draw(performance.now());
					}
				});
			});
			await open(page, demo, { path: `${EDIT}#booking-rules` });
			await firstFocus(page);
			const shortest = page.getByLabel('Shortest booking');
			await shortest.click();
			await page.keyboard.press('ControlOrMeta+a');
			await page.evaluate(() => Reflect.get(window, 'drawHeld')());
			await page.keyboard.type('2 h');
			await expect(shortest).toBeFocused();
			await expect(shortest).toHaveValue('2 h');
			await expect(page.getByText('1 unsaved change')).toBeVisible();
			await button(page, 'Save').click();
			await expect(form(page)).toHaveCount(0);
			const stored = await Effect.runPromise(demo.client.RoomDetails({ id: studio.id }));
			expect(stored?.record).toMatchObject({ shortestBooking: 120, bookable: studio.bookable });
		});

		test('a wrong pair is told at both inputs, and one correction clears it', async ({
			page,
			start
		}) => {
			await open(page, await start(few), { path: `${EDIT}#booking-rules` });
			await ready(page);
			const [shortest, longest] = [
				page.getByLabel('Shortest booking'),
				page.getByLabel('Longest booking')
			];
			await shortest.fill('4 h');
			await longest.fill('90');
			await button(page, 'Save').click();
			await expect(page.getByText(SHORTEST)).toHaveCount(2);
			await expect(shortest).toBeFocused();
			await expect(shortest).toBeInViewport({ ratio: 1 });
			for (const input of [shortest, longest]) {
				await expect(input).toHaveAttribute('aria-invalid', 'true');
				await expect(input).toHaveAccessibleDescription(new RegExp(SHORTEST));
			}
			await expect(link(page, 'Booking rules')).toHaveAccessibleName('Booking rules 2 problems');
			await longest.fill('5 h');
			await expect(page.getByText(SHORTEST)).toHaveCount(0);
			await expect(link(page, 'Booking rules')).toHaveAccessibleName('Booking rules');
			await button(page, 'Save').click();
			await expect(form(page)).toHaveCount(0);
		});

		test('the keyboard alone reaches each input of the form, sees it and saves', async ({
			page,
			start
		}) => {
			const demo = await start(few);
			await open(page, demo, { path: EDIT });
			await ready(page);
			const { keyboard } = page;
			const wanted = await form(page)
				.locator(':is(input, textarea, [role=textbox], [role=combobox]):visible')
				.count();
			const reached = new Set<string>();
			const covered: string[] = [];
			while (!(await button(page, 'Save').evaluate((node) => node === document.activeElement))) {
				const at = await page.evaluate(async () => {
					const frame = () => new Promise((drawn) => requestAnimationFrame(drawn));
					await frame();
					await frame();
					const { activeElement: node } = document;
					if (!(node instanceof HTMLElement)) return undefined;
					const { x, y, width, height } = node.getBoundingClientRect();
					const top = document.elementFromPoint(x + width / 2, y + Math.min(height / 2, 20));
					const isInput = node.matches('input, textarea, [role=textbox], [role=combobox]');
					const isSeen = top !== null && (node.contains(top) || top.contains(node));
					return { id: node.id, isInput, isSeen, isIn: node.closest('[role=dialog]') !== null };
				});
				if (at?.isIn && at.isInput) reached.add(at.id);
				if (at?.isIn && !at.isSeen) covered.push(at.id);
				if (reached.size > 60) break;
				await keyboard.press('Tab');
			}
			expect(covered).toEqual([]);
			expect(reached.size).toBe(wanted);

			while (
				!(await link(page, 'Booking rules').evaluate((node) => node === document.activeElement))
			)
				await keyboard.press('Shift+Tab');
			await keyboard.press('Enter');
			const bookable = page.getByRole('checkbox', { name: 'Bookable by members' });
			await expect(bookable).toBeFocused();
			await keyboard.press('Tab');
			await keyboard.press('ControlOrMeta+a');
			await keyboard.type('0:45');
			await expect(page.getByText('= 45 min')).toBeVisible();
			await keyboard.press('ControlOrMeta+s');
			await expect(saved(page)).toBeVisible();
			await expect(page.getByLabel('Shortest booking')).toBeFocused();
			await keyboard.press('Escape');
			await expect(form(page)).toHaveCount(0);
			const stored = await Effect.runPromise(demo.client.RoomDetails({ id: studio.id }));
			expect(stored?.record).toMatchObject({ shortestBooking: 45 });
		});

		test('nothing moves when a note, a count or the mark in the row appears', async ({
			page,
			start
		}) => {
			const width = viewport.width === 390 ? 320 : viewport.width;
			await page.setViewportSize({ ...viewport, width });
			await open(page, await start(few), { path: EDIT });
			await ready(page);
			const inputs = 'section, h2, input, textarea, button, [role=textbox]';
			const before = await placesIn(page, inputs);
			await page.getByRole('checkbox', { name: 'Bookable by members' }).click();
			await expect(form(page).getByRole('status').getByText('Not in use')).toBeVisible();
			expect(await placesIn(page, inputs)).toEqual(before);
			await page.getByRole('checkbox', { name: 'Bookable by members' }).click();
			await page.setViewportSize(viewport);
			await page.getByLabel('Name').fill('');
			await link(page, 'Texts').click();
			await expect(link(page, 'Texts')).toHaveAttribute('aria-current', 'true');
			const inBar = '[data-slot=bar], [data-slot=bar] a, [data-slot=bar] li';
			const bar = await placesIn(page, inBar);
			await button(page, 'Save').click();
			await expect(link(page, 'Details')).toHaveAccessibleName('Details 1 problem');
			expect(await placesIn(page, inBar)).toEqual(bar);
		});

		test('an answer on a page starts where the groups of its form start', async ({ page }) => {
			await openBoard(page, '/exhibits/compass');
			await button(page, 'Loan slip').click();
			const group = page.getByRole('dialog').getByRole('heading', { level: 2 }).last();
			await expect(group).toBeVisible();
			const { x } = await boxOf(group);
			await button(page, 'Write slip').click();
			const term = page.getByRole('term').filter({ hasText: 'Number' });
			await expect(term).toBeVisible();
			expect((await boxOf(term)).x).toBe(x);
		});

		test('of three languages the switch stays on the screen with the row', async ({ page }) => {
			await openBoard(page, '/exhibits/new');
			await firstFocus(page);
			await expect(page.getByRole('toolbar')).toHaveCount(1);
			await link(page, 'Guide').click();
			await expect(page.getByRole('textbox', { name: 'Guide (English, optional)' })).toBeFocused();
			await expect(link(page, 'Guide')).toBeInViewport({ ratio: 1 });
			const german = page.getByRole('radio', { name: 'German' });
			await expect(german).toBeInViewport({ ratio: 1 });
			await german.click();
			await expect(
				page.getByRole('textbox', { name: 'Guide (German, optional)' })
			).toBeInViewport();
			const [links, languages] = [
				await boxOf(row(page)),
				await boxOf(page.getByRole('radiogroup', { name: 'Language' }))
			];
			const isBeside =
				Math.abs(links.y + links.height / 2 - languages.y - languages.height / 2) < 4;
			expect(isBeside).toBe(viewport.width === 1440);
		});
	});
