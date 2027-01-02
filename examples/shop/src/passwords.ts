import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import * as Effect from 'effect/Effect';

export interface Kept {
	readonly salt: Uint8Array;
	readonly hash: Uint8Array;
}

const COST = { N: 2 ** 14, r: 8, p: 5 };
const BYTES = 32;

const hashOf = (password: string, salt: Uint8Array) =>
	Effect.callback<Uint8Array>((resume) =>
		scrypt(password.normalize(), salt, BYTES, COST, (failure, hash) =>
			resume(failure ? Effect.die(failure) : Effect.succeed(hash))
		)
	);

const nobody: Kept = { salt: randomBytes(16), hash: randomBytes(BYTES) };

export const keep = (password: string) => {
	const salt = randomBytes(16);
	return Effect.map(hashOf(password, salt), (hash): Kept => ({ salt, hash }));
};

export const matches = (password: string, { salt, hash }: Kept = nobody) =>
	Effect.map(hashOf(password, salt), (given) => timingSafeEqual(given, hash));
