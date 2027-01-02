import * as Effect from 'effect/Effect';
import { matches } from './passwords.ts';

const ACCOUNTS = [
	{
		email: 'ada@example.com',
		person: { id: 'ada', name: 'Ada' },
		salt: Buffer.from('a9d01e2ebe4df2158a87d74b5c9365a3', 'hex'),
		hash: Buffer.from('056ddc5c0c1f9decfb00ae3caa8e80eaff62be2b8211c650b067faff4bb9eee8', 'hex')
	}
];

export const accounts = {
	signIn: (email: string, password: string) => {
		const account = ACCOUNTS.find((each) => each.email === email.trim().toLowerCase());
		return Effect.map(matches(password, account), (fits) => (fits ? account?.person : undefined));
	},
	find: (id: string | undefined) =>
		Effect.sync(() => ACCOUNTS.find(({ person }) => person.id === id)?.person)
};
