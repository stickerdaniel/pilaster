import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, open, set, test } from './demo.ts';

const few = { ...set, bookings: [], repairs: [], quotes: [] };
const [studio] = set.rooms;
if (!studio) throw new Error('no room');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog', { name: `Edit ${studio.name}` });
const german = (page: Page) =>
	page.getByRole('textbox', { name: 'Description (German, optional)', exact: true });

const openWithSlowTasks = async (page: Page, url: string) => {
	await page.addInitScript(() => {
		Reflect.deleteProperty(window, 'scheduler');
		Reflect.deleteProperty(Window.prototype, 'scheduler');
		const post = MessagePort.prototype.postMessage;
		const held: Array<() => void> = [];
		let holds = false;
		MessagePort.prototype.postMessage = function (message: unknown) {
			const send = () => Reflect.apply(post, this, [message]);
			if (holds) held.push(send);
			else send();
		};
		Object.assign(window, {
			holdTasks: () => (holds = true),
			runTasks: () => {
				holds = false;
				for (const send of held.splice(0)) send();
			}
		});
	});
	await open(page, { url }, { path: `/rooms/${studio.id}/edit` });
	await firstFocus(page);
	await expect(page.getByRole('toolbar')).toHaveCount(4);
	await german(page).click();
	await page.keyboard.press('ControlOrMeta+a');
};
const call = (page: Page, name: 'holdTasks' | 'runTasks') =>
	page.evaluate((name) => void Reflect.get(window, name)(), name);

test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const width of [1440, 390])
	test.describe(`at ${width} px`, () => {
		test.use({ viewport: { width, height: 900 } });

		for (const [way, save] of [
			['a click on "Save"', (page: Page) => button(page, 'Save').click()],
			[
				'the keys for "Save and keep editing"',
				(page: Page) => page.keyboard.press('ControlOrMeta+s')
			]
		] as const)
			test(`${way} right after the last key saves the whole text`, async ({ page, start }) => {
				const demo = await start(few);
				await openWithSlowTasks(page, demo.url);
				await call(page, 'holdTasks');
				await page.keyboard.type('Hell und ruhig');
				await save(page);
				await call(page, 'runTasks');
				await expect
					.poll(async () => {
						const stored = await Effect.runPromise(demo.client.RoomDetails({ id: studio.id }));
						return stored?.record.description?.de;
					})
					.toBe('Hell und ruhig');
			});

		test('"Cancel" right after the last key asks before the text is lost', async ({
			page,
			start
		}) => {
			const demo = await start(few);
			await openWithSlowTasks(page, demo.url);
			await call(page, 'holdTasks');
			await page.keyboard.type('Hell und ruhig');
			await button(page, 'Cancel').click();
			await call(page, 'runTasks');
			await expect(page.getByRole('alertdialog')).toBeVisible();
			await button(page, 'Keep editing').click();
			await expect(form(page)).toBeVisible();
			await expect(german(page)).toHaveText('Hell und ruhig');
		});
	});
