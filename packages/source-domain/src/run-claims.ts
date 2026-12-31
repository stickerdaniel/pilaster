import type { Progress } from '@alchemy.run/domain/Projection';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { offersIn, relationsOf } from '#repo/core/internal';
import { listedOf, offeredBy, type Listed } from './origin.ts';

export interface Claim {
	readonly holds: readonly string[];
	readonly needs: readonly string[];
}

export interface Holding {
	readonly holds: readonly string[];
	readonly receipt: Parameters<Progress['caughtUp']>[0];
	readonly until: number;
}

export const contestedIn = (own: Listed) => {
	const { aggregate, sighted } = own.origin;
	const offers = Object.entries(offersIn(sighted.schema)).flatMap(([path, { has = {} }]) => {
		const among = Object.values(has).filter(
			(other) => offeredBy(own, other).origin.aggregate === aggregate
		);
		return among.length > 0 ? [{ path, through: among.map((other) => other.through) }] : [];
	});
	const holds = new Set(offers.flatMap(({ through }) => through));
	return relationsOf(sighted.schema).flatMap(({ field, relation }) =>
		holds.has(field) || offers.some(({ path }) => path === field)
			? [{ field, isHeld: holds.has(field), table: listedOf(relation(), field).shape.name }]
			: []
	);
};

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
