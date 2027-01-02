import { defineConfig } from '@playwright/test';
import type { Drawn } from '../e2e/day.ts';
import demo from '../playwright.config.ts';

export default defineConfig<object, Drawn>({
	...demo,
	testDir: '.',
	outputDir: '../../../scratch/e2e/pictures',
	globalSetup: undefined,
	use: {
		...demo.use,
		blur: true,
		viewport: { width: 1280, height: 860 },
		deviceScaleFactor: 2,
		contextOptions: { reducedMotion: 'reduce' },
		timezoneId: 'Europe/Berlin',
		launchOptions: { args: ['--font-render-hinting=none'] }
	},
	projects: [{ name: 'pictures' }]
});
