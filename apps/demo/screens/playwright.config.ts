import { defineConfig } from '@playwright/test';
import demo from '../playwright.config.ts';

export default defineConfig({
	...demo,
	testDir: '.',
	outputDir: '../../../scratch/e2e/screens',
	globalSetup: './build.ts',
	workers: 4,
	maxFailures: 1,
	reporter: [['line'], ['./reporter.ts']],
	use: { ...demo.use, trace: 'off', launchOptions: { args: ['--font-render-hinting=none'] } },
	projects: [{ name: 'screens' }]
});
