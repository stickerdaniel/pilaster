import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { People } from './people.ts';
import type { Person } from './reader.ts';

export const personNow = Effect.map(
	Effect.serviceOption(People),
	(found) =>
		(id: string): Effect.Effect<Person | null, unknown> =>
			Option.match(found, {
				onNone: () =>
					Effect.fail('Nobody provides Records.People, so the run cannot ask for its person'),
				onSome: ({ now }) => Effect.map(now(id), (person) => (person ?? null) as Person | null)
			})
);
