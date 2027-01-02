import './storage.ts';
import { PEOPLE } from '../../../examples/sales/src/session.ts';

const SESSION = 'admin/session';

const sessionOf = (id: string) =>
	JSON.stringify({ person: PEOPLE.find((person) => person.id === id), token: id });

export const isNew = () => localStorage.getItem(SESSION) === null;

export const goOnAs = (id: string) => {
	const session = sessionOf(id);
	if (localStorage.getItem(SESSION) === session) return false;
	localStorage.setItem(SESSION, session);
	dispatchEvent(new Event('storage'));
	return true;
};
