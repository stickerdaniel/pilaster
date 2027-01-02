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

export const keyboardOpensWithFocus = (page: Page, covered: number) =>
	page.evaluate((covered) => {
		const screen = window.visualViewport;
		if (!screen) throw new Error('No visual viewport');
		const left = window.innerHeight - covered;
		const { focus } = HTMLElement.prototype;
		HTMLElement.prototype.focus = function (options) {
			focus.call(this, options);
			if (!this.matches('input, textarea')) return;
			Object.defineProperty(screen, 'height', { configurable: true, get: () => left });
			if (!options?.preventScroll)
				Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => left });
			screen.dispatchEvent(new Event('resize'));
		};
	}, covered);
