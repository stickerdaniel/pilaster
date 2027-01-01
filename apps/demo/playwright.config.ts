import { defineConfig } from '@playwright/test';

const run = (process.env['E2E_RUN'] ??= String(process.pid));

const LIMIT = 45_000;

export default defineConfig({
	testDir: 'e2e',
	globalSetup: './e2e/build.ts',
	testMatch: '*.e2e.ts',
	outputDir: `../../scratch/e2e/${run}`,
	fullyParallel: true,
	forbidOnly: Boolean(process.env['CI']),
	workers: 3,
	timeout: 180_000,
	expect: { timeout: LIMIT },
	reporter: 'list',
	use: {
		viewport: { width: 1440, height: 900 },
		actionTimeout: LIMIT,
		navigationTimeout: LIMIT,
		trace: { mode: 'retain-on-failure', screenshots: false }
	},
	projects: [
		{
			name: 'chromium',
			use: {
				browserName: 'chromium',
				launchOptions: {
					args: ['--font-render-hinting=none'],
					ignoreDefaultArgs: ['--hide-scrollbars']
				}
			}
		},
		{ name: 'firefox', use: { browserName: 'firefox' } },
		{
			name: 'webkit',
			use: {
				browserName: 'webkit',
				launchOptions: { env: { ...process.env, WEBKIT_SKIA_ENABLE_CPU_RENDERING: '1' } }
			}
		}
	]
});
