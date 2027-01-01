import { randomUUID } from 'node:crypto';
import * as Effect from 'effect/Effect';

const people = new Map<string, string>();

export const sessions = {
	open: (person: string) =>
		Effect.sync(() => {
			const token = randomUUID();
			people.set(token, person);
			return token;
		}),
	personOf: (token: string) => Effect.sync(() => people.get(token)),
	close: (token: string) => Effect.sync(() => void people.delete(token))
};
