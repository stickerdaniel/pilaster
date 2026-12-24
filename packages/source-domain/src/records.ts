import type { Right } from '#repo/core';
import { aggregateWith, type Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { byHandWith } from './origin.ts';
import { resourceWith } from './resource.ts';

export const recordsOf = <Session extends Right, Person extends Actor>(
	setup: Setup<Session, Person>
) => ({
	Aggregate: aggregateWith(setup),
	ByHand: byHandWith<Person>(),
	Resource: resourceWith(setup)
});
