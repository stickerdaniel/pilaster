import type { Page } from '@playwright/test';

const openByClick = () => {
	HTMLInputElement.prototype.showPicker = function () {
		this.click();
	};
};

export const catchPickers = async (page: Page, browserName: string) => {
	page.on('filechooser', () => undefined);
	if (browserName === 'webkit') await page.addInitScript(openByClick);
};
