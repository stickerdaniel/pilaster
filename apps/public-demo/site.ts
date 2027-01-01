import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const OUT = join(import.meta.dirname, 'dist');
const INLINE = /<(script|style)>([^]*?)<\/\1>/g;

const hashesOf = (page: string, tag: string) =>
	[...page.matchAll(INLINE)]
		.filter(([, name]) => name === tag)
		.map(([, , text = '']) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);

export const policyOf = (page: string) =>
	Object.entries({
		'default-src': ["'none'"],
		'script-src': ["'self'", ...hashesOf(page, 'script')],
		'style-src': ["'self'", ...hashesOf(page, 'style')],
		'font-src': ["'self'"],
		'style-src-attr': ["'unsafe-inline'"],
		'img-src': ["'self'", 'blob:', 'data:'],
		'worker-src': ["'self'"],
		'frame-src': ["'self'"],
		'frame-ancestors': ["'self'"],
		'base-uri': ["'none'"],
		'form-action': ["'none'"]
	})
		.map(([name, sources]) => [name, ...sources].join(' '))
		.join('; ');

if (import.meta.main) {
	const page = join(OUT, 'demo/index.html');
	const headers = `/*
  Content-Security-Policy: ${policyOf(await readFile(page, 'utf8'))}
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff

/demo/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
	await writeFile(join(OUT, '_headers'), headers);
	await writeFile(join(OUT, '_redirects'), '/ /demo/ 302\n');
	await rename(page, join(OUT, 'index.html'));
}
