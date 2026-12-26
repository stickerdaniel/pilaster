import * as Digest from 'effect/crypto/Digest';
import * as Effect from 'effect/Effect';

export const keyHashOf = (key: string): Effect.Effect<string> =>
	Digest.Digest.use((digest) =>
		digest.digestHex(Digest.sha256, new TextEncoder().encode(key))
	).pipe(Effect.provide(Digest.layerWebCrypto));
