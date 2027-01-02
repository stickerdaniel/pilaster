import { defineConfig } from '@playwright/test';
import type { Drawn } from '../e2e/day.ts';
import demo from '../playwright.config.ts';

export default defineConfig<object, Drawn>({
	...demo,
	testDir: '.',
	outputDir: '../../../scratch/e2e/screens',
	globalSetup: './build.ts',
	workers: 4,
	maxFailures: 1,
	reporter: [['line'], ['./reporter.ts']],
	use: {
		...demo.use,
		blur: true,
		trace: 'off',
		launchOptions: { args: ['--font-render-hinting=none'] }
	},
	projects: [{ name: 'screens' }]
});
