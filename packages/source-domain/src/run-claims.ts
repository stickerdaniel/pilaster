import type { Progress } from '@alchemy.run/domain/Projection';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';

export interface Claim {
	readonly holds: readonly string[];
	readonly needs: readonly string[];
}

export interface Holding {
	readonly holds: readonly string[];
	readonly receipt: Parameters<Progress['caughtUp']>[0];
}

export const firstToClaim = <Line>(
	lines: readonly Line[],
	claimOf: (line: Line) => Claim,
	holding: readonly Holding[]
) => {
	const held = new Set(holding.flatMap(({ holds }) => holds));
	return lines.filter((line) => {
		const { holds, needs } = claimOf(line);
		const isFree = !needs.some((id) => held.has(id));
		for (const id of holds) held.add(id);
		return isFree;
	});
};

export const stillLate = (
	list: Progress,
	holding: readonly Holding[],
	timeout: Duration.Input
): Effect.Effect<readonly Holding[]> =>
	Effect.map(
		Effect.forEach(
			holding,
			(each) =>
				list.caughtUp(each.receipt, { timeout }).pipe(
					Effect.timeout(timeout),
					Effect.as([]),
					Effect.catch(() => Effect.succeed([each]))
				),
			{ concurrency: 'unbounded' }
		),
		(late) => late.flat()
	);
