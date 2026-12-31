import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Query } from 'effect/ui';

export const AT_WORK = 'data-at-work';
const POPUP = ['dialog', 'alertdialog', 'menu', 'listbox'].map((role) => `[role=${role}]`).join();
const GONE = ['[data-slot=toast]', '[data-closed]', '[data-closed] *'].join();
const WORK = `:is([${AT_WORK}], [data-slot=popover-content], ${POPUP}):not(${GONE})`;

export const AtWork = Context.Reference<() => boolean>('ui/AtWork', {
	defaultValue: () => () => globalThis.document?.querySelector(WORK) != null
});

const ownChanges = new WeakMap<object, number>();

export const changedHere = (cache: Query.Cache['Service']) =>
	Effect.map(Clock.currentTimeMillis, (at) => void ownChanges.set(cache, at));

export const heldStill = Effect.fnUntraced(function* <A, E, R, E2, R2>(
	shown: Effect.Effect<AsyncResult.AsyncResult<A, E2>, never, R2>,
	read: Effect.Effect<A, E, R>,
	{ cache, since }: { readonly cache: Query.Cache['Service']; readonly since: number }
) {
	const isAtWork = yield* AtWork;
	const before = yield* shown;
	const answer = yield* read;
	const isKept =
		AsyncResult.isSuccess(before) &&
		before.timestamp >= since &&
		before.timestamp > (ownChanges.get(cache) ?? 0) &&
		isAtWork();
	return isKept ? before.value : answer;
});
