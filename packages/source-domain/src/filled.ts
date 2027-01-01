import type { Progress } from '@alchemy.run/domain/Projection';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import type { Listed } from './origin.ts';
import { ListFilling } from './refusals.ts';
import { openEventsInMemory, openJournals, type Kept, type RecordStore } from './store.ts';

const LAST_ROWS_WITHIN = '1 second';

export interface Look {
	readonly alone: Semaphore.Semaphore;
	readonly unread: Map<string, Kept>;
	again?: Effect.Effect<void>;
	lookedAt?: number;
}

interface Looks {
	readonly turn: Semaphore.Semaphore;
	readonly of: Map<Listed, Look>;
}

const looks = new WeakMap<object, Looks>();
const filled = new WeakSet<Progress>();

const looksIn = Effect.map(openJournals, (journals) => {
	const found = looks.get(journals) ?? { turn: Semaphore.makeUnsafe(1), of: new Map() };
	looks.set(journals, found);
	return found;
});

export const lookOf = (listed: Listed) =>
	Effect.map(looksIn, ({ of, turn }) => {
		const look = of.get(listed) ?? { alone: Semaphore.makeUnsafe(1), unread: new Map() };
		of.set(listed, look);
		return { look, turn };
	});

export const isWhole = ({ lookedAt, unread }: Look) => lookedAt !== undefined && unread.size === 0;

export const isFilledByDomain = ({ origin }: Listed) =>
	Effect.map(openEventsInMemory, (eventsInMemory) => eventsInMemory || origin.begins === undefined);

export const journalFor = ({ origin }: Listed) =>
	Effect.flatMap(openJournals, (journalOf) => journalOf(origin.aggregate));

export const isFilled = Effect.fnUntraced(function* ({ rows }: Listed) {
	const progress = yield* rows.Progress as Context.Key<never, Progress>;
	if (filled.has(progress)) return true;
	const { complete } = yield* progress.history;
	if (!complete) return false;
	yield* Effect.sleep(LAST_ROWS_WITHIN);
	filled.add(progress);
	return true;
});

type Refusal = (lists: readonly Listed[], begins: boolean) => Effect.Effect<void, ListFilling>;

const refuseUnlessWhole = Effect.fnUntraced(function* (
	listed: Listed,
	begins: boolean
): Effect.fn.Return<void, ListFilling, RecordStore> {
	const { look } = yield* lookOf(listed);
	if (begins && isWhole(look) && look.again) yield* look.alone.withPermits(1)(look.again);
	if (isWhole(look)) return;
	if ((yield* isFilledByDomain(listed)) && (yield* isFilled(listed))) return;
	return yield* new ListFilling();
});

export const openRefusal = Effect.map(
	Effect.context<RecordStore>(),
	(store): Refusal =>
		(lists, begins) =>
			Effect.forEach(
				new Set(lists),
				(listed) => Effect.provideContext(refuseUnlessWhole(listed, begins), store),
				{ concurrency: 'unbounded', discard: true }
			)
);
