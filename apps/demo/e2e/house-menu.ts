import { expect, type BrowserContext, type Page } from '@playwright/test';
import { openBoard } from './demo.ts';

export const FIRST = ['Rooms', 'Bookings', 'Repairs', 'People', 'Parcels'];

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const openHouse = (page: Page, path = '/rooms') => openBoard(page, path, 'e2e/house.html');
export const listOf = (page: Page, name: string) => page.getByRole('list', { name, exact: true });
export const expectPins = (page: Page, names: readonly string[]) =>
	expect(listOf(page, 'Pinned').getByRole('link')).toHaveText([...names]);
export const field = (page: Page) => page.getByRole('textbox', { name: 'Find a resource' });
export const panel = (page: Page) => page.getByRole('dialog', { name: /^All resources/ });
export const filmPins = (pages: Page | BrowserContext) =>
	pages.addInitScript(() => {
		const seen = new Set<string>();
		const look = () => {
			const list = document.querySelector('[aria-label=Pinned]');
			if (list || seen.size > 0)
				seen.add([...(list?.querySelectorAll('a') ?? [])].map((a) => a.textContent).join());
			requestAnimationFrame(look);
		};
		look();
		Object.assign(window, { seenPins: () => [...seen] });
	});
export const lateStorage = (page: Page) =>
	page.addInitScript(() => {
		const store = Storage.prototype;
		const { getItem, setItem, removeItem, key } = store;
		const lengthOf = Object.getOwnPropertyDescriptor(store, 'length')?.get;
		let held: Map<string, string> | undefined;
		const isLate = (storage: Storage, name: string) =>
			storage === localStorage && name.startsWith('admin/') ? held : undefined;
		Object.assign(store, {
			getItem(this: Storage, name: string) {
				const late = isLate(this, name);
				return late ? (late.get(name) ?? null) : getItem.call(this, name);
			},
			setItem(this: Storage, name: string, value: string) {
				isLate(this, name)?.set(name, value);
				setItem.call(this, name, value);
			},
			removeItem(this: Storage, name: string) {
				isLate(this, name)?.delete(name);
				removeItem.call(this, name);
			},
			key(this: Storage, index: number) {
				return held && this === localStorage
					? ([...held.keys()][index] ?? null)
					: key.call(this, index);
			}
		});
		Object.defineProperty(store, 'length', {
			get(this: Storage) {
				return held && this === localStorage ? held.size : lengthOf?.call(this);
			}
		});
		window.addEventListener(
			'storage',
			(event) => {
				if (held) event.stopImmediatePropagation();
			},
			true
		);
		Object.assign(window, {
			stallStorage: () => {
				const names = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));
				held = new Map(names.map((name) => [name ?? '', localStorage.getItem(name ?? '') ?? '']));
			},
			releaseStorage: () => {
				held = undefined;
				window.dispatchEvent(new StorageEvent('storage'));
			}
		});
	});
export const stallStorage = (page: Page) =>
	page.evaluate(() => Reflect.get(window, 'stallStorage')());
export const releaseStorage = (page: Page) =>
	page.evaluate(() => Reflect.get(window, 'releaseStorage')());
export const seenPins = (page: Page) => page.evaluate(() => Reflect.get(window, 'seenPins')());
