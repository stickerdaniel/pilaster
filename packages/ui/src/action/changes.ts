import * as Option from 'effect/Option';
import * as Predicate from 'effect/Predicate';
import * as AsyncResult from 'effect/reactivity/AsyncResult';

export interface Change {
	readonly id: string;
	readonly at: number;
}

export const readAt = <A, E>(result: AsyncResult.AsyncResult<A, E>) => {
	if (AsyncResult.isSuccess(result)) return result.timestamp;
	return AsyncResult.isFailure(result) && Option.isSome(result.previousSuccess)
		? result.previousSuccess.value.timestamp
		: Infinity;
};

export const behindSince = <A, E>(result: AsyncResult.AsyncResult<A, E>) => {
	const value = Option.getOrUndefined(AsyncResult.value(result));
	return Predicate.hasProperty(value, 'behindSince') && Predicate.isNumber(value.behindSince)
		? value.behindSince
		: undefined;
};

export const changesAfter = <C extends Change, A, E>(
	changes: readonly C[],
	result: AsyncResult.AsyncResult<A, E>
) => {
	const holdsUntil = Math.min(readAt(result), behindSince(result) ?? Infinity);
	return changes.filter(({ at }) => at >= holdsUntil);
};

export const isBehind = <A, E>(changes: readonly Change[], result: AsyncResult.AsyncResult<A, E>) =>
	behindSince(result) !== undefined ||
	(AsyncResult.isFailure(result) && changesAfter(changes, result).length > 0);
