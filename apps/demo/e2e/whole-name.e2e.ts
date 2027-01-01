import { expect } from '@playwright/test';
import { firstFocus, open, set, test } from './demo.ts';

const [room] = set.rooms as [(typeof set.rooms)[number]];
const made = (id: string, name: string) => ({ ...room, id, name });
const roomsBeside = (others: number) => [
	...set.rooms,
	...Array.from({ length: others }, (_, at) => made(`7${at + 10}`, `Ivory ${at + 1} Nook`)),
	made('801', 'Müller Nook'),
	made('802', 'Muller Nook')
];

for (const [answeredBy, others] of [
	['the browser', 0],
	['the server', 60]
] as const)
	for (const [typed, expected] of [
		['muller nook', 'Muller Nook'],
		['müller nook', 'Müller Nook']
	] as const)
		test(`a person types ${typed} and Enter takes this room, offered by ${answeredBy}`, async ({
			page,
			start
		}) => {
			const bookings = set.bookings.slice(0, 40);
			const demo = await start({ ...set, bookings, rooms: roomsBeside(others) });
			await open(page, demo, { path: '/repairs/new' });
			await firstFocus(page);
			const field = page.locator('button').and(page.getByRole('combobox', { name: 'Room' }));
			await field.click();
			const search = page.getByRole('combobox', { name: 'Search room' });
			await search.fill(typed);
			await expect(page.getByRole('option')).toHaveText([
				/^M.ller Nook/,
				/^M.ller Nook/,
				/^New room/
			]);
			await page.keyboard.press('Enter');
			await expect(search).toHaveCount(0);
			await expect(field).toHaveText(expected);
		});
