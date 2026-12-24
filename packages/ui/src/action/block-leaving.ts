import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { Router, Subscription } from 'effect/ui';

export const blockLeaving = <Msg>(stopped: (attempt: Router.Attempt) => Msg) =>
	Subscription.direct(
		'blockLeaving',
		[],
		null,
		(context: Context.Context<Router.Router>, { emit }: Subscription.DirectControls<null, Msg>) => {
			const scope = Scope.makeUnsafe();
			Router.Router.use((router) =>
				router.block('surface', (attempt) => emit(stopped(attempt)))
			).pipe(Scope.provide(scope), Effect.runSyncWith(context));
			return () => Effect.runSync(Scope.close(scope, Exit.void));
		}
	);
