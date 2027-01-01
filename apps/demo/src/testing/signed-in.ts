import { tokenOf } from '../acting.ts';
import { persons } from '../persons.ts';
import { PEOPLE } from './board-people.ts';

const signedInFrom = (people: ReadonlyArray<{ readonly id: string }>) => (id: string) =>
	JSON.stringify({
		person: people.find((person) => person.id === id),
		token: tokenOf(id, crypto.randomUUID())
	});

export const signedInAs = signedInFrom(persons);
export const signedInOnBoard = signedInFrom(Object.values(PEOPLE));
