import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import type * as HttpClient from 'effect/http/HttpClient';
import * as Layer from 'effect/Layer';
import type * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import type { Router } from 'effect/ui';
import { mountAdmin } from '#repo/ui';
import type { Sessions } from '#repo/ui/internal';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { readable } from '../src/testing/readable.ts';
import '../src/app.css';

type Given = HttpClient.HttpClient | KeyValueStore.KeyValueStore | Router.Router | Sessions;
interface Opened {
	readonly views: Parameters<typeof mountAdmin<Given, never>>[0];
}
type Calls = Record<PropertyKey, (...given: readonly unknown[]) => unknown>;

export type Late<Handle> = {
	readonly [Name in keyof Handle]: Handle[Name] extends (...given: infer Given) => infer Answer
		? (...given: Given) => Promise<Awaited<Answer>>
		: never;
};

declare global {
	interface Window {
		started?: Promise<void>;
	}
}

export const launch = <O extends Opened, E, Handle extends object>(
	opened: Effect.Effect<O, E, Scope.Scope>,
	handleOn: (opened: O) => Handle
) => {
	const ready = Promise.withResolvers<Calls>();
	window.started = ready.promise.then(() => undefined);
	const app = Effect.map(opened, (opened) => {
		const mounted = mountAdmin(opened.views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
		ready.resolve(handleOn(opened) as Calls);
		return mounted;
	}).pipe(
		Effect.tapCause((cause) => Effect.sync(() => ready.reject(readable(Cause.squash(cause)))))
	);
	Effect.runFork(Layer.launch(Layer.unwrap(app)));
	return new Proxy({} as Late<Handle>, {
		get:
			(_, name) =>
			async (...given: readonly unknown[]) => {
				const handle = await ready.promise;
				try {
					return await handle[name]?.(...given);
				} catch (failure) {
					throw readable(failure);
				}
			}
	});
};
