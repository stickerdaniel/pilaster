import type { VaultError } from '@alchemy.run/domain/VaultError';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Schema from 'effect/Schema';
import { PRODUCT_NAME, secretsIn } from '#repo/core/internal';

type Fields = Schema.Struct.Fields;

export interface KeysNote {
	readonly stands: () => Effect.Effect<boolean>;
	readonly write: () => Effect.Effect<void>;
}

export class SecretKeys extends Context.Service<
	SecretKeys,
	{
		readonly closed: (subject?: string) => Effect.Effect<boolean>;
		readonly remembers: (note: KeysNote) => Effect.Effect<void>;
		readonly hasRoot: Effect.Effect<boolean>;
		readonly among: (subjects: readonly string[]) => Effect.Effect<readonly string[], VaultError>;
	}
>()(`${PRODUCT_NAME}/SecretKeys`) {}

export const secretKeysOf = ({ fields }: { readonly fields: Fields }) =>
	secretsIn(fields).length > 0
		? (SecretKeys as unknown as Effect.Effect<SecretKeys['Service']>)
		: Effect.succeed(undefined);
