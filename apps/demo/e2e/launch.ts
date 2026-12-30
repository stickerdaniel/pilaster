import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import type { openShop } from '../src/testing/shop.ts';
import '../src/app.css';

type Given = Layer.Services<Effect.Success<typeof openShop>['views']['layer']>;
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
	}).pipe(Effect.tapCause((cause) => Effect.sync(() => ready.reject(Cause.squash(cause)))));
	Effect.runFork(Layer.launch(Layer.unwrap(app)));
	return new Proxy({} as Late<Handle>, {
		get:
			(_, name) =>
			async (...given: readonly unknown[]) => {
				const handle = await ready.promise;
				return handle[name]?.(...given);
			}
	});
};
