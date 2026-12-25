import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';

export const Run = UiSchema.TaggedEnum({
	Idle: {},
	Sending: {},
	Lacking: { title: Schema.String, reason: Schema.String },
	Refused: { title: Schema.String, reason: Schema.String },
	Unanswered: {}
});
export type Run = typeof Run.Type;

const RESENDS = 3;
const unknown = { _tag: 'Unknown' } as const;

export const untilAnswered = <A, E extends { readonly _tag: string }, R>(
	send: Effect.Effect<A, E, R>
) =>
	send.pipe(
		Effect.timeoutOrElse({
			duration: '5 seconds',
			orElse: () => Effect.fail(unknown)
		}),
		Effect.retry({
			while: ({ _tag }) => _tag === unknown._tag,
			times: RESENDS,
			schedule: Schedule.exponential('1 second')
		})
	);
