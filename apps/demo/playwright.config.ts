import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	globalSetup: './e2e/build.ts',
	testMatch: '*.e2e.ts',
	outputDir: '../../scratch/e2e',
	fullyParallel: true,
	forbidOnly: Boolean(process.env['CI']),
	workers: 3,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: 'list',
	use: {
		viewport: { width: 1440, height: 900 },
		launchOptions: {
			args: ['--font-render-hinting=none'],
			ignoreDefaultArgs: ['--hide-scrollbars']
		}
	}
});
