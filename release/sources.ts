import { join } from 'node:path';
import manifest from './package.json' with { type: 'json' };

const { exports, name } = manifest;

export const PACKAGE = name;
export const SOURCES = new Map(
	Object.entries(exports).flatMap(([path, file]) =>
		typeof file === 'string'
			? [
					[
						path.replace('.', name),
						join(import.meta.dirname, '..', file.replace('dist', 'packages').replace(/js$/, 'ts'))
					] as const
				]
			: []
	)
);
