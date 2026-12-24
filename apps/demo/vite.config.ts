import tailwindcss from '@tailwindcss/vite';
import * as Effect from 'effect/Effect';
import * as Scope from 'effect/Scope';
import { defineConfig, type Plugin } from 'vite';
import { generateFixtures } from './src/fixtures.ts';
import { startDemo } from './src/testing/server.ts';

const startApi = generateFixtures(Date.now(), 1000).pipe(
	Effect.flatMap(({ set }) => startDemo(set)),
	Effect.provideService(Scope.Scope, Scope.makeUnsafe())
);

const demoApi: Plugin = {
	name: 'demo-api',
	apply: (_, { command, isPreview }) => command === 'serve' && !isPreview,
	config: async () => {
		const { url } = await Effect.runPromise(startApi);
		return { server: { proxy: { '/api': url } } };
	}
};

export default defineConfig({
	plugins: [tailwindcss(), demoApi],
	server: { host: '127.0.0.1', open: '/bookings' }
});
