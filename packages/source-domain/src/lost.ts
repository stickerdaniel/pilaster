import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { refuse } from '#repo/core/internal';

type Lost = readonly [part: string, name: string];

export const lostMistake = (its: string, lost: readonly Lost[]) =>
	`${its} lacks ${lost.map(([, name]) => name).join(', ')}. Add what Records.all returned to the model: ${[...new Set(lost.map(([part]) => `${part}: [...resources.${part}]`))].join(', ')}`;

export const checkServed = (
	...needed: ReadonlyArray<readonly [...Lost, member: Context.Key<never, unknown>]>
) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			const lost: Lost[] = [];
			for (const [part, name, member] of needed)
				if (Option.isNone(yield* Effect.serviceOption(member))) lost.push([part, name]);
			if (lost.length > 0) refuse(lostMistake('The model of this server', lost));
		})
	);
