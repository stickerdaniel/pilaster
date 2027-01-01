import { tokenOf } from '../acting.ts';
import { persons } from '../persons.ts';

export const signedInAs = (id: string) =>
	JSON.stringify({
		person: persons.find((person) => person.id === id),
		token: tokenOf(id, crypto.randomUUID())
	});
