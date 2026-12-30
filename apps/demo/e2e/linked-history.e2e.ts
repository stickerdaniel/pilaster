import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, test } from './demo.ts';

const [repair] = set.repairs.filter(({ archived, internal }) => !archived && !internal) as [
	(typeof set.repairs)[number]
];
const [firm] = set.firms as unknown as [(typeof set.firms)[number]];
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const LINK = { id: `${repair.id}:${firm.id}` };
const CHANGES = 28;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const history = (page: Page) => page.getByRole('region', { name: /^History/ });
const entries = (page: Page) => history(page).getByRole('listitem');

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
]) {
	test(`the keyboard opens the earlier entries of a repair at ${viewport.width} px, and the focus goes with them`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		const { client } = demo;
		await Effect.runPromise(
			Effect.gen(function* () {
				yield* client.AddQuote({
					repair: [repair.id],
					firm: [firm.id],
					price: 100,
					day: '2027-01-04'
				});
				for (let at = 1; at <= CHANGES; at++)
					yield* client.UpdateQuote({ ...LINK, revision: at, changes: { price: 100 + at } });
			})
		);
		await page.setViewportSize(viewport);
		await open(page, demo, { path: `/repairs/${repair.id}` });
		await expect(entries(page)).toHaveCount(3);
		await expect(entries(page).first()).toContainText(`Changed the link to ${firm.name}`);
		await button(page, 'Show more entries').press('Enter');
		await expect(entries(page)).toHaveCount(25);
		await button(page, 'Show earlier entries').press('Enter');
		await expect(history(page)).toContainText(`Linked ${firm.name}`);
		await expect(button(page, 'Show earlier entries')).toHaveCount(0);
		await page.keyboard.press('Tab');
		const reached = history(page).locator(':focus');
		await expect(reached).toHaveText(firm.name);
		await expect(entries(page).nth(25).getByRole('link')).toBeFocused();
		await expect(reached).toBeInViewport();
		await Effect.runPromise(client.RemoveQuote(LINK));
		await expect(entries(page).first()).toContainText(`Removed ${firm.name}`);
	});
}
