import * as Schema from 'effect/Schema';
import type { AnyAction } from './action.ts';
import type { RecordOf } from './record.ts';
import { actionsOf, type AnyResource } from './resource.ts';
import type { Right } from './right.ts';

const Changes = { changesAt: Schema.optionalKey(Schema.Number) };

const availability = <Reason extends Schema.Constraint>(reason: Reason) =>
	Schema.TaggedUnion({
		Open: Changes,
		Blocked: { ...Changes, reason },
		Absent: Changes
	});

interface MayChange {
	readonly changesAt?: number;
}

export type Availability<Reason = { readonly _tag: string }> = MayChange &
	(
		| { readonly _tag: 'Open' }
		| { readonly _tag: 'Blocked'; readonly reason: Reason }
		| { readonly _tag: 'Absent' }
	);

export type ActionOf<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number],
	AnyAction
>;

type Alone<A extends AnyAction> = A extends { readonly on: undefined } ? A : never;

type Blocks<A extends AnyAction> = NonNullable<ReturnType<NonNullable<A['blockedBy']>>>;

type AvailabilityOf<A extends AnyAction> = {
	readonly [Each in A as Each['actionName']]: Availability<Blocks<Each>>;
};

export type AvailableAlone<R extends AnyResource> = AvailabilityOf<Alone<ActionOf<R>>>;
export type AvailableOn<R extends AnyResource> = AvailabilityOf<
	Exclude<ActionOf<R>, Alone<ActionOf<R>>>
>;

export const Available = <
	const Name extends string,
	Reason extends Schema.Constraint = typeof Schema.Never
>(
	names: readonly Name[],
	reason?: Reason
) => {
	const answer = availability(reason ?? (Schema.Never as unknown as Reason));
	return Schema.Struct(
		Object.fromEntries(names.map((name) => [name, answer])) as Record<Name, typeof answer>
	);
};

export const AvailableIn = (actions: readonly AnyAction[]) =>
	Available(
		actions.map(({ actionName }) => actionName),
		Schema.Union(actions.flatMap(({ command }) => command.rejects))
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

type Holds = (right: Right) => boolean;

const answer = (
	actions: readonly AnyAction[],
	of: (action: AnyAction) => Availability
): Readonly<Record<string, Availability>> =>
	Object.fromEntries(actions.map((action) => [action.actionName, of(action)]));

export const availableAlone = <R extends AnyResource>(resource: R, holds: Holds) =>
	answer(
		actionsOf(resource).filter(({ on }) => !on),
		({ right }) => ({ _tag: holds(right) ? 'Open' : 'Absent' })
	) as AvailableAlone<R>;

const actionsOn = (resource: AnyResource) => actionsOf(resource).filter(({ on }) => on);

type BlocksOf<R extends AnyResource> = {
	readonly [A in ActionOf<R> as [Blocks<A>] extends [never] ? never : A['actionName']]?: (
		record: RecordOf<R['schema']>
	) => Blocks<A> | undefined;
};

export const availableOn = <R extends AnyResource>(
	resource: R,
	record: RecordOf<R['schema']>,
	holds: Holds,
	blocks: BlocksOf<R> = {}
) => {
	const reasons = new Map<string, (record: never) => { readonly _tag: string } | undefined>(
		Object.entries(blocks)
	);
	return answer(actionsOn(resource), (action) => {
		const state = holds(action.right)
			? stateAvailability(action, record)
			: ({ _tag: 'Absent' } as const);
		const reason =
			state._tag === 'Open'
				? (reasons.get(action.actionName) ?? action.blockedBy)?.(record as never)
				: undefined;
		return reason ? { _tag: 'Blocked', reason } : state;
	}) as AvailableOn<R>;
};

export const availableAfter = <R extends AnyResource>(
	resource: R,
	available: AvailableOn<R>,
	record: RecordOf<R['schema']>
) => {
	const known = new Map<string, Availability>(Object.entries(available));
	const before = ({ actionName }: AnyAction) => known.get(actionName) ?? { _tag: 'Absent' };
	const held = new Set(
		actionsOn(resource).flatMap((action) =>
			before(action)._tag === 'Absent' ? [] : [action.right]
		)
	);
	return answer(actionsOn(resource), (action) => {
		const now = stateAvailability(action, record);
		if (now._tag === 'Absent' || before(action)._tag !== 'Absent')
			return now._tag === 'Absent' ? now : before(action);
		return held.has(action.right) && !action.blockedBy ? now : { _tag: 'Absent' };
	}) as AvailableOn<R>;
};
