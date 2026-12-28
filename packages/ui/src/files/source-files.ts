import * as Effect from 'effect/Effect';
import type { FileFailure, FileSource } from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import type { Kit } from '../pages/kit.ts';
import { NO_RIGHT } from '../pages/refusals.ts';
import { queriesOf } from '../resource/resource-queries.ts';

const LOST = 'The connection was lost.';

export const failureText = (failure: FileFailure) => {
	if (failure._tag === 'Refused') return failure.text;
	return failure._tag === 'Denied' ? NO_RIGHT : LOST;
};

export const filesOf = ({ whole }: Pick<Kit, 'whole'>) => {
	const { Holds } = queriesOf(whole);
	const ask = <A>(call: (files: FileSource) => Effect.Effect<A, FileFailure>) =>
		Effect.flatMap(Effect.flatten(Holds), ({ source: { files }, whileSignedIn }) =>
			files
				? whileSignedIn(untilAnswered(Effect.flatMap(files, call)))
				: Effect.die(new Error(`The source of ${whole.resourceName} has no files`))
		);
	return { Holds: Effect.flatten(Holds), ask };
};
