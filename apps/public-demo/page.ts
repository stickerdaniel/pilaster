import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { HtmlServer } from 'effect/ui/html';
import type { Plugin } from 'vite';
import manifest from '../../release/package.json' with { type: 'json' };
import { barOf, Outline } from './src/frame.ts';

const ROOT = join(import.meta.dirname, '../..');
const EXAMPLE = 'examples/sales';
const SOURCES = join(ROOT, EXAMPLE, 'src');

const linesOf = (file: string) =>
	readFileSync(join(SOURCES, file), 'utf8').trimEnd().split('\n').length;

const sign = () =>
	[
		...readFileSync(join(ROOT, 'apps/demo/src/brand/sign.svg'), 'utf8').matchAll(/ d="([^"]+)"/g)
	].map(([, path = '']) => path);

const bar = (base: string) =>
	barOf({
		base,
		product: 'Pilaster',
		sign: sign(),
		repository: manifest.repository.url.replace(/^git\+|\.git$/g, ''),
		example: EXAMPLE,
		linesOf,
		lines: readdirSync(SOURCES)
			.filter((file) => file.endsWith('.ts'))
			.reduce((sum, file) => sum + linesOf(file), 0)
	});

export const frame = (): Plugin => {
	let base = '';
	return {
		name: 'frame',
		configResolved: (config) => {
			base = config.base;
		},
		transformIndexHtml: {
			order: 'pre',
			handler: async (html) => {
				const above = await Effect.runPromise(HtmlServer.renderToHtml(bar(base), {}));
				const outline = await Effect.runPromise(HtmlServer.renderToHtml(Outline, {}));
				return html.replace('<!--bar-->', above.html).replace('<!--outline-->', outline.html);
			}
		}
	};
};
