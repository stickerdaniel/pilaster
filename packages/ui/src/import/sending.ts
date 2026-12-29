import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type { Sending } from '../pages/importing.ts';
import { ImportCalls } from '../resource/panel-queries.ts';
import { ANSWERED_WITHIN, isLost } from './checking.ts';
import { paced } from './pace.ts';

const AT_ONCE = 2;
const AGAIN = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('10 seconds')]);

export const sent = ({ id, parts }: Sending) =>
	Effect.gen(function* () {
		const { imports, whileSignedIn } = yield* ImportCalls;
		if (!imports) return;
		const pace = paced();
		const give = Effect.fnUntraced(function* (part: number) {
			yield* pace.rest;
			const rows = parts.at(part);
			const call = Effect.suspend(() => imports.give(id, part, rows)).pipe(
				Effect.timeoutOrElse({
					duration: ANSWERED_WITHIN,
					orElse: () => Effect.fail({ _tag: 'Unknown' } as const)
				}),
				Effect.retry({ while: isLost, schedule: AGAIN })
			);
			yield* whileSignedIn(call);
		});
		yield* Effect.forEach(
			Array.from({ length: parts.count }, (_, part) => part),
			give,
			{ concurrency: AT_ONCE, discard: true }
		);
	}).pipe(Effect.ignore);
