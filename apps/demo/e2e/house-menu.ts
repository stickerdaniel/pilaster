import { expect, type Page } from '@playwright/test';
import { openBoard } from './demo.ts';

export const FIRST = ['Rooms', 'Bookings', 'Repairs', 'People', 'Parcels'];

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const openHouse = (page: Page, path = '/rooms') => openBoard(page, path, 'e2e/house.html');
export const listOf = (page: Page, name: string) => page.getByRole('list', { name, exact: true });
export const expectPins = (page: Page, names: readonly string[]) =>
	expect(listOf(page, 'Pinned').getByRole('link')).toHaveText([...names]);
export const field = (page: Page) => page.getByRole('textbox', { name: 'Find a resource' });
export const panel = (page: Page) => page.getByRole('dialog', { name: /^All resources/ });
export const filmPins = (page: Page) =>
	page.addInitScript(() => {
		const seen = new Set<string>();
		const look = () => {
			const list = document.querySelector('[aria-label=Pinned]');
			if (list) seen.add([...list.querySelectorAll('a')].map((a) => a.textContent).join());
			requestAnimationFrame(look);
		};
		look();
		Object.assign(window, { seenPins: () => [...seen] });
	});
export const seenPins = (page: Page) => page.evaluate(() => Reflect.get(window, 'seenPins')());
