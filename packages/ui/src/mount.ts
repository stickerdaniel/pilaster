import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import type * as HttpClient from 'effect/http/HttpClient';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import type { Component, Route } from 'effect/ui';
import { BrowserHost } from 'effect/ui/html';
import { SignInOpens } from '#repo/fields/internal';
import { browserRouter } from './browser-router.ts';
import { focusHeadings, listening } from './focus.ts';
import { takeLettersAsTyped } from './letters-as-typed.ts';
import type { LogoSource } from './logo.ts';
import { ignoreRestingPointer } from './resting-pointer.ts';
import { rememberScroll } from './scroll-memory.ts';
import { SessionGate, sessionNow, SignIn, type SignedInApp } from './session/gate.ts';
import { Sessions, type SessionOptions } from './session/sessions.ts';
import { openRows } from './table/row-links.ts';
import { showTrigger } from './trigger-in-view.ts';

const followWindow = Effect.map(listening, ({ signal }) => {
	const dark = matchMedia('(prefers-color-scheme: dark)');
	const follow = () => document.documentElement.classList.toggle('dark', dark.matches);
	follow();
	dark.addEventListener('change', follow, { signal });
	document.addEventListener('keydown', showTrigger, { capture: true, signal });
	ignoreRestingPointer(signal);
	takeLettersAsTyped(signal);
});

const followTabs = Effect.gen(function* () {
	const { followStore } = yield* Sessions;
	yield* Stream.fromEventListener(window, 'storage').pipe(
		Stream.runForEach(() => followStore),
		Effect.forkScoped({ startImmediately: true })
	);
	yield* followStore;
});

const signInOpens = Layer.effect(
	SignInOpens,
	Effect.map(Sessions, ({ state }) =>
		SubscriptionRef.changes(state).pipe(
			Stream.filter(({ ended }) => ended),
			Stream.as(undefined)
		)
	)
);

const storeOfAdmin = Layer.effect(
	KeyValueStore.KeyValueStore,
	Effect.map(KeyValueStore.KeyValueStore, KeyValueStore.prefix('admin/'))
).pipe(
	Layer.provide(
		Layer.catchCause(
			KeyValueStore.layerStorage(() => localStorage),
			() => KeyValueStore.layerMemory
		)
	)
);

const fontLoaded = Effect.promise(() => Promise.allSettled([document.fonts.load("1em 'Geist'")]));

const outlivesTheTab = FetchHttpClient.layer.pipe(
	Layer.provideMerge(Layer.succeed(FetchHttpClient.RequestInit, { keepalive: true }))
);

export const mountAdmin = <PagesNeed, SignInNeeds>(
	pages: {
		readonly routes: Route.AnyUnion;
		readonly home: string;
		readonly title: string;
		readonly logo?: LogoSource | undefined;
		readonly person: SessionOptions['person'];
		readonly layer: Layer.Layer<SignedInApp, never, PagesNeed>;
	},
	{
		root,
		signIn,
		signOut,
		...session
	}: Omit<SessionOptions, 'home' | 'title' | 'logo' | 'person' | 'signOut'> & {
		readonly root: Element;
		readonly signOut?: (token: string) => Effect.Effect<unknown, unknown, HttpClient.HttpClient>;
		readonly signIn: Component.Mountable<typeof SignIn.props.Type, never, SignInNeeds>;
	}
) =>
	Layer.unwrap(
		Effect.as(
			Effect.all([followWindow, followTabs, fontLoaded]),
			Layer.mergeAll(
				BrowserHost.mount(SessionGate, sessionNow, root),
				openRows,
				rememberScroll,
				focusHeadings
			)
		)
	).pipe(
		Layer.provide(Layer.merge(pages.layer, SignIn.toLayer(signIn))),
		Layer.provide(signInOpens),
		Layer.provide(
			Sessions.layer({
				...session,
				home: pages.home,
				title: pages.title,
				logo: pages.logo,
				person: pages.person,
				...(signOut && { signOut: (token) => Effect.provide(signOut(token), outlivesTheTab) })
			})
		),
		Layer.provide([browserRouter({ routes: pages.routes }), FetchHttpClient.layer, storeOfAdmin])
	);
