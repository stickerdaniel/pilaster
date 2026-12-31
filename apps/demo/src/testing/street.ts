import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type * as Admin from '#repo/core';

export const readsWith = <R extends Admin.Right>(right: R) => {
	const read = (queryName: string) => ({
		kind: 'Query' as const,
		queryName,
		middleware: [right] as const
	});
	return {
		list: read('Page'),
		total: read('Count'),
		lastPage: read('LastPage'),
		record: read('Record'),
		choices: read('Choices')
	};
};

export const sourceOf = <A extends { readonly id: string }, Available = Record<never, never>>(
	name: string,
	records: readonly A[],
	asked: string[],
	available = {} as Available
) => {
	const rowOf = (record: A) => ({ record, labels: {}, available });
	const answer = <B>(value: B) =>
		Effect.sync(() => {
			asked.push(name);
			return value;
		});
	return {
		list: () => answer({ entries: records.map(rowOf), previous: null, next: null }),
		total: () => answer(records.length),
		lastPage: () => answer(null),
		get: (id: string) =>
			answer(
				Option.map(
					Option.fromUndefinedOr(records.find((record) => record.id === id)),
					(record) => ({
						...rowOf(record),
						removed: false,
						history: []
					})
				)
			),
		available: Effect.succeed({}),
		choices: () => Effect.succeed({ entries: [], complete: true }),
		run: () => Effect.die('A street has no actions')
	};
};
