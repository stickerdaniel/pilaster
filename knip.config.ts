import type { KnipConfig } from 'knip';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

export default {
	workspaces: { 'apps/demo': { entry: ['e2e/{board,gallery}.ts', 'alchemy.run.ts'] } },
	ignore: ['examples/**'],
	ignoreDependencies: [new RegExp(`^@${PRODUCT_NAME}/`)]
} satisfies KnipConfig;
