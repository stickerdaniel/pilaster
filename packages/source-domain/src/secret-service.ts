import type { VaultError } from '@alchemy.run/domain/VaultError';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Schema from 'effect/Schema';
import { PRODUCT_NAME, secretsIn } from '#repo/core/internal';

type Fields = Schema.Struct.Fields;

export interface Holder {
	readonly subject: string;
	readonly holdsSecret: boolean;
}

export class SecretKeys extends Context.Service<
	SecretKeys,
	{
		readonly closed: (record?: Holder) => Effect.Effect<boolean>;
		readonly counts: (sealed: Effect.Effect<number>) => Effect.Effect<void>;
		readonly hasRoot: Effect.Effect<boolean>;
		readonly among: (subjects: readonly string[]) => Effect.Effect<readonly string[], VaultError>;
	}
>()(`${PRODUCT_NAME}/SecretKeys`) {}

export const secretKeysOf = ({ fields }: { readonly fields: Fields }) =>
	secretsIn(fields).length > 0
		? (SecretKeys as unknown as Effect.Effect<SecretKeys['Service']>)
		: Effect.succeed(undefined);
