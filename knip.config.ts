import type { KnipConfig } from 'knip';
import { PRODUCT_NAME } from './packages/core/src/product-name.ts';

export default {
	ignoreDependencies: [new RegExp(`^@${PRODUCT_NAME}/`)]
} satisfies KnipConfig;
