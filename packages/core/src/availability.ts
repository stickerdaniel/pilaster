import * as Schema from 'effect/Schema';
import type { AnyAction, During } from './action.ts';
import type { RecordOf } from './record.ts';
import { actionsOf, type AnyResource } from './resource.ts';
import type { Right } from './right.ts';
import { readSeen } from './seen.ts';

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

type Reason = { readonly _tag: string };

const ABSENT = { _tag: 'Absent' } as const;

export type ActionOf<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number],
	AnyAction
>;

type Alone<A extends AnyAction> = A extends { readonly on: undefined } ? A : never;

type EarlyIn<D> = D extends (record: never) => During<infer Reason> ? Reason : never;

type Blocks<A extends AnyAction> =
	NonNullable<ReturnType<NonNullable<A['blockedBy']>>> | EarlyIn<NonNullable<A['during']>>;

type AvailabilityOf<A extends AnyAction> = {
	readonly [Each in A as Each['actionName']]: Availability<Blocks<Each>>;
};

export type AvailableAlone<R extends AnyResource> = AvailabilityOf<Alone<ActionOf<R>>>;
export type AvailableOn<R extends AnyResource> = AvailabilityOf<
	Exclude<ActionOf<R>, Alone<ActionOf<R>>>
>;

type Reasons = Readonly<Record<string, Schema.Constraint>>;

export const Available = <
	const Name extends string,
	const Blocked extends Reasons = Record<never, never>
>(
	names: readonly Name[],
	blocked?: Blocked
) =>
	Schema.Struct({
		...Object.fromEntries(names.map((name) => [name, availability(Schema.Never)])),
		...Object.fromEntries(
			Object.entries<Schema.Constraint>(blocked ?? {}).map(([name, reason]) => [
				name,
				availability(reason)
			])
		)
	} as unknown as {
		readonly [Each in Name | Extract<keyof Blocked, string>]: ReturnType<
			typeof availability<Each extends keyof Blocked ? Blocked[Each] : typeof Schema.Never>
		>;
	});

export const AvailableIn = (actions: readonly AnyAction[]) =>
	Available(
		[],
		Object.fromEntries(
			actions.map(({ actionName, command }) => [actionName, Schema.Union(command.rejects)])
		)
	);

export const stateAvailability = (
	{ when }: Pick<AnyAction, 'when'>,
	record: object
): Availability<never> => {
	const belongs = Object.entries(when).every(([field, states]) =>
		states?.includes(Reflect.get(record, field))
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

const inTime = (
	{ from = -Infinity, until = Infinity, early }: During<Reason>,
	now: number,
	blocked: () => Reason | undefined
): Availability => {
	if (now >= until) return ABSENT;
	const isEarly = now < from;
	const changesAt = isEarly ? from : until;
	const change = changesAt === Infinity ? {} : { changesAt };
	const reason = isEarly ? early : blocked();
	if (reason) return { _tag: 'Blocked', reason, ...change };
	return { _tag: isEarly ? 'Absent' : 'Open', ...change };
};

export const availableOn = <R extends AnyResource>(
	resource: R,
	record: RecordOf<R['schema']>,
	{
		holds,
		now,
		withheld = [],
		blocks = {}
	}: {
		readonly holds: Holds;
		readonly now: number;
		readonly withheld?: readonly string[];
		readonly blocks?: BlocksOf<R>;
	}
) => {
	const reasons = new Map<string, (record: never) => Reason | undefined>(Object.entries(blocks));
	return answer(actionsOn(resource), (action) => {
		if (!holds(action.right)) return ABSENT;
		const blockedBy = reasons.get(action.actionName) ?? action.blockedBy;
		const answered = readSeen(
			record,
			(field) => withheld.includes(field),
			(seen) =>
				stateAvailability(action, seen)._tag === 'Absent'
					? ABSENT
					: inTime(action.during?.(seen) ?? {}, now, () => blockedBy?.(seen))
		);
		return answered ?? ABSENT;
	}) as AvailableOn<R>;
};

export const nextChangeIn = (answers: readonly object[]) => {
	const times = answers.flatMap((available) =>
		Object.values<Availability>({ ...available }).flatMap(({ changesAt = [] }) => changesAt)
	);
	return times.length === 0 ? undefined : Math.min(...times);
};

export const availableAfter = <R extends AnyResource>(
	resource: R,
	available: AvailableOn<R>,
	record: RecordOf<R['schema']>
) => {
	const known = new Map<string, Availability>(Object.entries(available));
	const before = ({ actionName }: AnyAction) => known.get(actionName) ?? ABSENT;
	const held = new Set(
		actionsOn(resource).flatMap((action) =>
			before(action)._tag === 'Absent' ? [] : [action.right]
		)
	);
	return answer(actionsOn(resource), (action) => {
		const now = stateAvailability(action, record);
		if (now._tag === 'Absent' || before(action)._tag !== 'Absent')
			return now._tag === 'Absent' ? now : before(action);
		const isCertain = !action.blockedBy && !action.during;
		return held.has(action.right) && isCertain ? now : ABSENT;
	}) as AvailableOn<R>;
};
