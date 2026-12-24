import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { BrowserHost, BrowserRouter } from 'effect/ui/html';
import { focusHeadings, openRows, rememberScroll, SessionGate, sessionNow } from '#repo/ui';
import './app.css';
import { ApiUrl } from './connection.ts';
import { AppRoute, DemoPages, DemoSessions, printShapes } from './pages.ts';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const followScheme = () => document.documentElement.classList.toggle('dark', dark.matches);
followScheme();
dark.addEventListener('change', followScheme);

await Promise.allSettled([document.fonts.load('1em Geist')]);

if (import.meta.env.DEV) Effect.runSync(printShapes);

const root = document.getElementById('app') ?? document.body;

Layer.mergeAll(
	BrowserHost.mount(SessionGate, sessionNow, root),
	openRows,
	rememberScroll,
	focusHeadings
).pipe(
	Layer.provide(DemoPages),
	Layer.provide(DemoSessions.pipe(Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)))),
	Layer.provide([
		BrowserRouter.layer({ routes: AppRoute, scroll: false }),
		FetchHttpClient.layer,
		KeyValueStore.layerStorage(() => localStorage),
		Layer.succeed(ApiUrl, `${location.origin}/api`)
	]),
	Layer.launch,
	Effect.runFork
);
