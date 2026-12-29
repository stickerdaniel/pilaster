import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import * as Effect from 'effect/Effect';
import * as Scope from 'effect/Scope';
import { defineConfig, type Plugin } from 'vite';
import { generateFixtures } from './src/fixtures.ts';
import { startDemo } from './src/testing/server.ts';

const HOUR = 3_600_000;

const startApi = generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000).pipe(
	Effect.flatMap(({ set }) => startDemo(set)),
	Effect.provideService(Scope.Scope, Scope.makeUnsafe())
);

const demoApi: Plugin = {
	name: 'demo-api',
	apply: (_, { command, mode, isPreview }) => command === 'serve' && mode !== 'test' && !isPreview,
	config: async () => {
		const folder = mkdtempSync(join(tmpdir(), 'demo-'));
		process.env['TMPDIR'] = folder;
		process.once('exit', () => rmSync(folder, { recursive: true, force: true }));
		process.once('SIGINT', () => process.exit(130));
		const { url } = await Effect.runPromise(startApi);
		return { server: { proxy: { '/api': url } } };
	}
};

export default defineConfig({
	plugins: [tailwindcss(), demoApi],
	server: { host: '127.0.0.1', open: '/' }
});
