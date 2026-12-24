import * as Option from 'effect/Option';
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

export const changesAfter = <C extends Change, A, E>(
	changes: readonly C[],
	result: AsyncResult.AsyncResult<A, E>
) => changes.filter(({ at }) => at >= readAt(result));

export const isBehind = <A, E>(changes: readonly Change[], result: AsyncResult.AsyncResult<A, E>) =>
	AsyncResult.isFailure(result) && changesAfter(changes, result).length > 0;
