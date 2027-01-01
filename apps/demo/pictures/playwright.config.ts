import { defineConfig } from '@playwright/test';
import demo from '../playwright.config.ts';

export default defineConfig({
	...demo,
	testDir: '.',
	outputDir: '../../../scratch/e2e/pictures',
	globalSetup: undefined,
	use: {
		...demo.use,
		viewport: { width: 1280, height: 860 },
		deviceScaleFactor: 2,
		contextOptions: { reducedMotion: 'reduce' },
		timezoneId: 'Europe/Berlin',
		launchOptions: { args: ['--font-render-hinting=none'] }
	},
	projects: [{ name: 'pictures' }]
});
