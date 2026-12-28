import tailwindcss from '@tailwindcss/vite';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { defineConfig, type Plugin } from 'vite';
import { generateFixtures } from './src/fixtures.ts';
import { startDemo } from './src/testing/server.ts';

const HOUR = 3_600_000;

const scope = Scope.makeUnsafe();
const stop = () => Effect.runPromise(Scope.close(scope, Exit.void)).finally(() => process.exit());

const startApi = generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000).pipe(
	Effect.flatMap(({ set }) => startDemo(set)),
	Effect.provideService(Scope.Scope, scope)
);

const demoApi: Plugin = {
	name: 'demo-api',
	apply: (_, { command, mode, isPreview }) => command === 'serve' && mode !== 'test' && !isPreview,
	config: async () => {
		for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop);
		const { url } = await Effect.runPromise(startApi);
		return { server: { proxy: { '/api': url } } };
	}
};

export default defineConfig({
	plugins: [tailwindcss(), demoApi],
	server: { host: '127.0.0.1', open: '/' }
});
