import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { Records } from './records.ts';
import { PEOPLE } from './session.ts';

export const PeopleLive = Layer.succeed(Records.People, {
	now: (id) => Effect.sync(() => PEOPLE.find((person) => person.id === id))
});
