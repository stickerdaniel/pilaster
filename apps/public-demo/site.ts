import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const INLINE = /<(script|style)>([^]*?)<\/\1>/g;

const hashesOf = (page: string, tag: string) =>
	[...page.matchAll(INLINE)]
		.filter(([, name]) => name === tag)
		.map(([, , text = '']) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);

const policyOf = (page: string) =>
	Object.entries({
		'default-src': ["'none'"],
		'script-src': ["'self'", ...hashesOf(page, 'script')],
		'style-src': ["'self'", ...hashesOf(page, 'style')],
		'font-src': ["'self'"],
		'style-src-attr': ["'unsafe-inline'"],
		'img-src': ["'self'", 'blob:', 'data:'],
		'worker-src': ["'self'"],
		'frame-ancestors': ["'none'"],
		'base-uri': ["'none'"],
		'form-action': ["'none'"]
	})
		.map(([name, sources]) => [name, ...sources].join(' '))
		.join('; ');

const headersOf = (page: string) => {
	const files = new Set(page.match(/\/demo\/assets\/[^"]+/g));
	return [
		`/*\n  Content-Security-Policy: ${policyOf(page)}\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n`,
		...[...files].map((file) => `${file}\n  Cache-Control: public, max-age=31536000, immutable\n`)
	].join('\n');
};

export const publish = async (folder: string) => {
	const built = join(folder, 'demo/index.html');
	await writeFile(join(folder, '_headers'), headersOf(await readFile(built, 'utf8')));
	await writeFile(join(folder, '_redirects'), '/ /demo/ 302\n');
	await rename(built, join(folder, 'index.html'));
};

if (import.meta.main) await publish(join(import.meta.dirname, 'dist'));
