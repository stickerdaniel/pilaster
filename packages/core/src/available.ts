import type { During } from './action.ts';
import {
	ABSENT,
	actionsOn,
	answer,
	stateAvailability,
	type ActionOf,
	type Availability,
	type AvailableAlone,
	type AvailableOn,
	type Blocks,
	type Holds,
	type Reason
} from './availability.ts';
import type { RecordOf } from './record.ts';
import { actionsOf, type AnyResource } from './resource.ts';
import { readSeen } from './seen.ts';

export const availableAlone = <R extends AnyResource>(resource: R, holds: Holds) =>
	answer(
		actionsOf(resource).filter(({ on }) => !on),
		({ right }) => ({ _tag: holds(right) ? 'Open' : 'Absent' })
	) as AvailableAlone<R>;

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
