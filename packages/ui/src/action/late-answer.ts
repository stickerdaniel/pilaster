import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Sessions } from '../session/sessions.ts';

export const lateAnswer = Stream.unwrap(
	Effect.map(Sessions, ({ state }) => SubscriptionRef.changes(state))
).pipe(
	Stream.switchMap(({ ended }) =>
		Stream.fromEffect(Effect.as(Effect.sleep(ended ? 0 : '2 seconds'), !ended))
	)
);
