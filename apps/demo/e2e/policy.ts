import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const GUIDE = join(import.meta.dirname, '../../../docs/getting-started.md');

export const underPolicyOfDocs = async (page: Page, origin: string) => {
	const [, policy = ''] =
		/^Content-Security-Policy: (.+)$/m.exec(await readFile(GUIDE, 'utf8')) ?? [];
	const refused: string[] = [];
	await page.exposeFunction('refuse', (what: string) => refused.push(what));
	await page.addInitScript(() =>
		addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI, target }) => {
			const where = target instanceof Element ? target.outerHTML.slice(0, 200) : '';
			void Reflect.get(window, 'refuse')(`${effectiveDirective} ${blockedURI} ${where}`);
		})
	);
	await page.route(
		(address) => address.origin === origin && !/^\/(api|assets)\//.test(address.pathname),
		async (route) => {
			const response = await route.fetch();
			const headers = { ...response.headers(), 'content-security-policy': policy };
			await route.fulfill({ response, headers });
		}
	);
	return refused;
};
