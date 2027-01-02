import type { Page } from '@playwright/test';

export const KEYBOARD = 336;

export const keyboardCovers = (page: Page, covered: number) =>
	page.evaluate((covered) => {
		const screen = window.visualViewport;
		if (!screen) throw new Error('No visual viewport');
		Object.defineProperty(screen, 'height', {
			configurable: true,
			get: () => window.innerHeight - covered
		});
		screen.dispatchEvent(new Event('resize'));
	}, covered);
