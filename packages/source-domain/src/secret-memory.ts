import * as Domain from '@alchemy.run/domain';
import { KeyStore } from '@alchemy.run/domain/KeyStore';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as Redacted from 'effect/Redacted';
import { SecretKeys } from './secret-service.ts';

interface Keys {
	readonly get: (subject: string) => Effect.Effect<Option.Option<string>, Domain.VaultError>;
}

const KeysInMemory = Layer.effect(
	SecretKeys,
	Effect.map(KeyStore, (store) => ({
		closed: () => Effect.succeed(false),
		remembers: () => Effect.void,
		hasRoot: Effect.succeed(true),
		among: (subjects: readonly string[]) =>
			Effect.filter(subjects, (subject) =>
				Effect.map((store as unknown as Keys).get(subject), Option.isSome)
			)
	}))
);

export const layerSecretsMemory = (root: Redacted.Redacted<string>) =>
	Layer.merge(Domain.VaultLive.pipe(Layer.provide(Domain.RootKeyWrap(root))), KeysInMemory).pipe(
		Layer.provide(Domain.MemoryKeyStore)
	);
