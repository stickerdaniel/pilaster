import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { checkServed } from './served.ts';
import type { DeskChange } from '#repo/core/internal';
import type { StoreOfPerson } from './desk.ts';

const MOST_EVENTS = 50;

const leavesText = ({ _tag }: DeskChange) => _tag === 'KeepView' || _tag === 'DropView';

export const deskLive = ({ Store, Keep, Tidy }: StoreOfPerson) =>
	Layer.mergeAll(
		checkServed(['aggregates', 'PilasterDesk', Store as never]),
		Keep.toLayer(
			Effect.succeed(() => Effect.void),
			{ after: { events: MOST_EVENTS } }
		),
		Tidy.toLayer(
			Effect.map(
				Store,
				(stores) =>
					({ event: { id, changes } }) =>
						changes.some(leavesText)
							? Effect.orDie(Effect.asVoid(stores.compact(id, Keep)))
							: Effect.void
			)
		)
	);
