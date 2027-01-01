import type { Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { PilasterResultClosed, type ManyAction, type Working } from './run.ts';
import { rightsIn } from './standing.ts';

export const workIn = (
	works: readonly Working[],
	{ resource, action: name }: { readonly resource: string; readonly action: string }
) =>
	works.find(
		({ listed, action }) => listed.resourceName === resource && action.actionName === name
	);

export const closedIn = <Session extends Right, Person extends Actor>(
	{ session, holds }: Pick<Setup<Session, Person>, 'session' | 'holds'>,
	resources: ReadonlyArray<Pick<ManyAction, 'listed'>>,
	{ action }: Working,
	read: readonly string[],
	person: Person
): PilasterResultClosed | null => {
	const holdsRight = holds(person);
	const own = [session, ...rightsIn(action.command.middleware)].find((right) => !holdsRight(right));
	if (own) return new PilasterResultClosed({ right: own.key });
	const mayRead = (name: string) => {
		const right = resources
			.find(({ listed }) => listed.resourceName === name)
			?.listed.resource().right;
		return right !== undefined && holdsRight(right.list) && holdsRight(right.record);
	};
	return read.every(mayRead) ? null : new PilasterResultClosed({ right: null });
};
