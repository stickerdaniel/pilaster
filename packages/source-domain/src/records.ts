import type * as Context from 'effect/Context';
import type { Right } from '#repo/core/internal';
import { aggregateWith, type Setup } from './aggregate.ts';
import { allWith } from './all.ts';
import type { Actor } from './flat.ts';
import { byHandWith, rulesWith } from './origin.ts';
import type { Holds } from './references.ts';
import { peopleOf } from './people.ts';
import { resourceWith } from './resource.ts';
import { runsOf } from './run.ts';

export const recordsOf = <Session extends Right, Person extends Actor, Id>(
	setup: Setup<Session, Person> & { readonly person: Context.Key<Id, Person> }
) => {
	const runs = runsOf<Session, Person>(setup);
	return {
		Aggregate: aggregateWith(setup),
		Rules: rulesWith(setup.person, setup.holds as Holds),
		ByHand: byHandWith<Person>(),
		Resource: resourceWith<Session, Person, Id>(setup, runs),
		People: peopleOf<Person>(),
		all: allWith(setup, runs)
	};
};
