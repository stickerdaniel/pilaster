import type { AnyAction } from './action.ts';

interface Changes {
	readonly changesAt?: number;
}

export type Availability<Reason = { readonly _tag: string }> = Changes &
	(
		| { readonly _tag: 'Open' }
		| { readonly _tag: 'Blocked'; readonly reason: Reason }
		| { readonly _tag: 'Absent' }
	);

export const stateAvailability = (
	{ when }: Pick<AnyAction, 'when'>,
	record: object
): Availability<never> => {
	const values = new Map<string, unknown>(Object.entries(record));
	const belongs = Object.entries(when).every(([field, states]) =>
		states?.includes(values.get(field))
	);
	return { _tag: belongs ? 'Open' : 'Absent' };
};
