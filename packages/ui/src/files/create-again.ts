import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { isMadeBefore } from '#repo/core/internal';
import type { AnyRow, Kit, Values } from '../pages/kit.ts';
import { changedBy, newAttempt, type Attempt } from '../resource/resource-queries.ts';
import { foundIn } from './form-uploads.ts';
import type { Made } from './uploads.ts';

const NOT_YET = 5;

export interface Creating {
	readonly action: string;
	readonly typed: Values;
	readonly made: Made;
	readonly attempt: Attempt | null;
	readonly form: string;
}

export const createAgainOf = (kit: Kit) => {
	const { RunAction } = kit.queries;
	const { create, update, resource } = kit;
	const rereadAll = Effect.suspend(() =>
		Effect.forEach(changedBy(resource), (query) => query.invalidate(), { discard: true })
	);
	const run = (
		action: string,
		record: AnyRow['record'] | null,
		typed: Values,
		form: string,
		attempt: Attempt | null = null
	) => RunAction.use((send) => send({ action, record, typed, attempt, form }));
	return ({ action, typed, made, attempt: earlier, form }: Creating) =>
		Effect.gen(function* () {
			const attempt = earlier ?? { ...(yield* newAttempt), newId: made.id };
			const answer = yield* run(action, null, typed, form, attempt);
			if (answer._tag === 'Saved') yield* rereadAll;
			if (answer._tag !== 'Refused' || !create || !update || made.sent === null) return answer;
			if (!isMadeBefore(create, answer.rejection)) return answer;
			const found = yield* foundIn(kit, made.id).pipe(
				Effect.repeat({
					until: (found) => found !== undefined,
					times: NOT_YET,
					schedule: Schedule.spaced('1 second')
				})
			);
			if (!found) return answer;
			const record = { ...found.record, ...made.sent };
			const changed = yield* run(update.actionName, record, typed, form);
			if (changed._tag === 'Saved') yield* rereadAll;
			if (changed._tag === 'Unanswered') return { ...changed, attempt };
			const isKnown = changed._tag !== 'Refused' || changed.rejection._tag in create.refusals;
			return isKnown ? changed : answer;
		});
};
