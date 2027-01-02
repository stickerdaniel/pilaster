import { globSync } from 'node:fs';
import type { KnipConfig } from 'knip';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

const pages = globSync('e2e/*.html', { cwd: 'apps/demo' });
const scripts = pages.map((page) => page.replace(/html$/, 'ts'));

export default {
	workspaces: {
		'apps/demo': { entry: [...scripts, 'alchemy.run.ts'] },
		'apps/public-demo': {
			entry: ['src/ui.ts', 'properties/shop.ts'],
			ignoreDependencies: ['@alchemy.run/domain', 'tailwindcss']
		}
	},
	ignore: ['examples/**'],
	ignoreExportsUsedInFile: { interface: true, type: true },
	ignoreBinaries: ['fmt'],
	ignoreDependencies: [new RegExp(`^@${PRODUCT_NAME}/`)]
} satisfies KnipConfig;
