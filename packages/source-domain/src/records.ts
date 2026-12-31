import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type { Right } from '#repo/core/internal';
import { aggregateWith, type Setup } from './aggregate.ts';
import { allWith } from './all.ts';
import { deskOf } from './desk.ts';
import type { Actor } from './flat.ts';
import { lensWith } from './lens.ts';
import { linkWith } from './link.ts';
import { linkedPastOf } from './linked-past.ts';
import { byHandWith, rulesWith } from './origin.ts';
import { importsOf } from './import.ts';
import type { Holds } from './named.ts';
import { filterWith } from './own-filter.ts';
import { peopleOf } from './people.ts';
import { pulseOf } from './pulse.ts';
import { resourceWith } from './resource.ts';
import { runsOf } from './run.ts';
import { searchOf } from './search.ts';
import { isOfImport } from './strict.ts';
import { marksOf } from './notice-marks.ts';
import { Notices } from './notices.ts';
import { openHereRows, openNoticeRows } from './store.ts';
import { forgetInTeam, forgetViews, sharingOf } from './team.ts';
import { workWith } from './work.ts';

export const recordsOf = <Session extends Right, Person extends Actor, Id>(
	setup: Setup<Session, Person> & { readonly person: Context.Key<Id, Person> }
) => {
	const runs = runsOf<Session, Person>(setup);
	const imports = importsOf<Session, Person>(setup, runs);
	const desk = deskOf<Session, Person>(setup);
	const marks = marksOf<Session, Person>(setup);
	return {
		Aggregate: aggregateWith(setup),
		Link: linkWith(setup),
		Rules: rulesWith(setup.person, setup.holds as Holds),
		ByHand: byHandWith<Person>(),
		Resource: resourceWith<Session, Person, Id>(setup, { ...runs, ...imports }),
		Lens: lensWith<Person>(),
		Filter: filterWith<Person>(),
		Work: workWith<Session, Person>(setup.session),
		People: peopleOf<Person>(),
		Notices,
		isImport: ({ commandId }: { readonly commandId: string }) => isOfImport(commandId),
		Desk: {
			forget: (id: string) =>
				Effect.gen(function* () {
					yield* (yield* openHereRows).forget(id);
					yield* (yield* openNoticeRows).forget(id);
					const desks = yield* desk.Store;
					const receipt = yield* Effect.orDie(desks.rewrite(id, new desk.Forget()));
					yield* Effect.orDie(desks.rewritten(receipt));
					const marked = yield* marks.Store;
					const emptied = yield* Effect.orDie(marked.rewrite(id, new marks.Forget()));
					yield* Effect.orDie(marked.rewritten(emptied));
					yield* forgetInTeam(id);
				})
		},
		Team: { forget: forgetViews },
		all: allWith(setup, {
			runs,
			imports,
			desk,
			marks,
			sharingFor: sharingOf<Session, Person>(setup),
			pulse: pulseOf<Session, Person>(setup),
			search: searchOf<Session, Person>(setup),
			pastFor: linkedPastOf<Session, Person>(setup)
		})
	};
};
