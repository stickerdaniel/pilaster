import * as Effect from 'effect/Effect';
import { visit } from './app.ts';
import { openYard, PEOPLE, type Role } from './yard.ts';

export const openShifts = Effect.gen(function* () {
	const { views, ...yard } = yield* openYard;
	const open = Effect.fn(function* (
		url: string,
		role: Role = 'office',
		options: Omit<NonNullable<Parameters<typeof visit>[1]>, 'url' | 'person' | 'views'> = {}
	) {
		const session = yield* visit('', { ...options, url, person: PEOPLE[role].id, views });
		yield* session.answered;
		return session;
	});
	return { ...yard, open };
});
