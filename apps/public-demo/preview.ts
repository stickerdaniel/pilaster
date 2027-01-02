import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview, type Plugin } from 'vite';
import { publish } from './site.ts';

const headersIn = (text: string) =>
	text
		.trim()
		.split('\n\n')
		.map((rule) => {
			const [path = '', ...lines] = rule.split('\n');
			return { path, headers: lines.map((line) => line.trim().split(/: (.*)/, 2)) };
		});

const sends = (rules: ReturnType<typeof headersIn>): Plugin => ({
	name: 'headers',
	configurePreviewServer: ({ middlewares }) =>
		void middlewares.use(({ url = '' }, answer, next) => {
			for (const { path, headers } of rules)
				if (path === url || (path.endsWith('*') && url.startsWith(path.slice(0, -1))))
					for (const [name = '', value = ''] of headers) answer.setHeader(name, value);
			next();
		})
});

export const openBuilt = async () => {
	const site = await mkdtemp(join(tmpdir(), 'public-demo-'));
	const options = { root: import.meta.dirname, logLevel: 'warn' } as const;
	await build({ ...options, build: { outDir: join(site, 'demo'), emptyOutDir: true } });
	await publish(site);
	const server = await preview({
		...options,
		base: '/',
		build: { outDir: site },
		plugins: [sends(headersIn(await readFile(join(site, '_headers'), 'utf8')))],
		preview: { host: '127.0.0.1', port: 0 }
	});
	return {
		address: `${server.resolvedUrls?.local[0] ?? ''}demo/`,
		close: async () => {
			await server.close();
			await rm(site, { recursive: true });
		}
	};
};
