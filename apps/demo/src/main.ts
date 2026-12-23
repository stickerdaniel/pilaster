import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { QueryPersistence, Router } from 'effect/ui';
import { BrowserHost, BrowserRouter } from 'effect/ui/html';
import { App } from './App.ts';
import './app.css';
import { DemoApi } from './demo.ts';
import { AppRoute } from './routes.ts';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const followScheme = () => document.documentElement.classList.toggle('dark', dark.matches);
followScheme();
dark.addEventListener('change', followScheme);

await Promise.allSettled([document.fonts.load('1em Geist')]);

BrowserHost.mount(
	App,
	Router.props(AppRoute),
	document.getElementById('app') ?? document.body
).pipe(
	Layer.provide([
		BrowserRouter.layer({ routes: AppRoute }),
		DemoApi.layerClientHttp(`${location.origin}/api`).pipe(Layer.provide(FetchHttpClient.layer)),
		QueryPersistence.layerKvs({ prefix: 'demo', maxAge: '30 days' }).pipe(
			Layer.provide(KeyValueStore.layerStorage(() => localStorage))
		)
	]),
	Layer.launch,
	Effect.runFork
);
