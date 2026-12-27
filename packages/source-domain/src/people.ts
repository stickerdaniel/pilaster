import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { Person } from './reader.ts';

export interface PeopleOf<Someone> {
	readonly '~source-domain/People': Someone;
}

export interface Directory<Someone> {
	readonly now: (id: string) => Effect.Effect<Someone | null | undefined, unknown>;
}

const People = Context.Service<PeopleOf<unknown>, Directory<unknown>>()('source-domain/People');

export const peopleOf = <Someone>() =>
	People as unknown as Context.ServiceClass<PeopleOf<Someone>, string, Directory<Someone>>;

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
