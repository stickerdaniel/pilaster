import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';

export interface PeopleOf<Someone> {
	readonly '~source-domain/People': Someone;
}

export interface Directory<Someone> {
	readonly now: (id: string) => Effect.Effect<Someone | null | undefined, unknown>;
}

export const People = Context.Service<PeopleOf<unknown>, Directory<unknown>>()(
	'source-domain/People'
);

export const peopleOf = <Someone>() =>
	People as unknown as Context.ServiceClass<PeopleOf<Someone>, string, Directory<Someone>>;
