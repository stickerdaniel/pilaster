import { expect } from '@playwright/test';
import { firstFocus, open, set, test } from './demo.ts';

test.use({ channel: 'chromium' });
test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium lets a test fill a form');

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const KNOWN = {
	ADDRESS_HOME_LINE1: 'Hafenstraße 12',
	ADDRESS_HOME_LINE2: 'Gate B',
	ADDRESS_HOME_ZIP: '20457',
	ADDRESS_HOME_CITY: 'Hamburg',
	ADDRESS_HOME_COUNTRY: 'DE'
};

test('the browser fills every line with an address that it knows, and a save keeps it', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/locations/new' });
	await firstFocus(page);
	const address = page.getByRole('group', { name: 'Delivery address' });
	const street = address.getByRole('textbox', { name: 'Street and number' });
	await street.click();
	const browser = await page.context().newCDPSession(page);
	const { root } = await browser.send('DOM.getDocument');
	const id = await street.evaluate((line) => line.id);
	const { nodeId } = await browser.send('DOM.querySelector', {
		nodeId: root.nodeId,
		selector: `[id="${id}"]`
	});
	const { node } = await browser.send('DOM.describeNode', { nodeId });
	await browser.send('Autofill.enable');
	await browser.send('Autofill.trigger', {
		fieldId: node.backendNodeId,
		address: { fields: Object.entries(KNOWN).map(([name, value]) => ({ name, value })) }
	});
	await expect(address.getByRole('textbox', { name: 'City' })).toHaveValue('Hamburg');
	await expect(address.getByRole('combobox', { name: 'Country' })).toHaveValue('DE');
	await page.getByRole('textbox', { name: 'Name' }).fill('Harbour corner');
	await page.getByRole('button', { name: 'Create location' }).click();
	await expect(address).toHaveCount(0);
	await page.getByRole('searchbox', { name: 'Search active locations' }).fill('Harbour corner');
	await page.getByRole('link', { name: 'Harbour corner' }).click();
	await expect(page.locator('address')).toHaveText('Hafenstraße 12Gate BHamburg 20457Germany');
});
