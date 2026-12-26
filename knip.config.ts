import type { KnipConfig } from 'knip';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

export default {
	workspaces: { 'apps/demo': { entry: ['e2e/gallery.ts', 'alchemy.run.ts'] } },
	ignoreDependencies: [new RegExp(`^@${PRODUCT_NAME}/`)]
} satisfies KnipConfig;
