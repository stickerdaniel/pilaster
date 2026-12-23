import { join } from 'node:path';
import { build } from 'vite';

export default async () => {
	await build({ root: join(import.meta.dirname, '..'), logLevel: 'warn' });
};
