import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { checkServed } from './served.ts';
import type { DeskChange } from '#repo/core/internal';
import type { StoreOfPerson } from './desk.ts';
import type { MarksOfPerson } from './notice-marks.ts';
import type { PilasterTeam, PilasterKeepTeam, PilasterTidyTeam } from './team.ts';

const MOST_EVENTS = 50;

const leavesText = ({ _tag }: DeskChange) => _tag === 'KeepView' || _tag === 'DropView';

const keepingLive = (name: string, { Store, Keep }: Pick<StoreOfPerson, 'Store' | 'Keep'>) =>
	Layer.merge(
		checkServed(['aggregates', name, Store as unknown as Context.Key<never, unknown>]),
		Keep.toLayer(
			Effect.succeed(() => Effect.void),
			{ after: { events: MOST_EVENTS } }
		)
	);

const foldingLive = (
	name: string,
	{ Store, Keep, Tidy }: Pick<StoreOfPerson, 'Store' | 'Keep' | 'Tidy'>,
	isFolded: (change: DeskChange) => boolean = () => true
) =>
	Layer.merge(
		keepingLive(name, { Store, Keep }),
		Tidy.toLayer(
			Effect.map(
				Store,
				(stores) =>
					({ event: { id, changes } }) =>
						changes.some(isFolded)
							? Effect.orDie(Effect.asVoid(stores.compact(id, Keep)))
							: Effect.void
			)
		)
	);

export const deskLive = (desk: StoreOfPerson) => foldingLive('PilasterDesk', desk, leavesText);

export const marksLive = (marks: Pick<MarksOfPerson, 'Store' | 'Keep'>) =>
	keepingLive('PilasterNoticeMarks', marks as never);

export const teamLive = (team: {
	readonly Store: typeof PilasterTeam;
	readonly Keep: typeof PilasterKeepTeam;
	readonly Tidy: typeof PilasterTidyTeam;
}) => foldingLive('PilasterTeam', team as never);
