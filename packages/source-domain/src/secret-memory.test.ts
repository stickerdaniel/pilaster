import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { layerSecretsMemory } from './secret-keys.ts';
import { SecretKeys } from './secret-service.ts';

test('keys in memory open what they sealed and know which records have one', () =>
	Effect.gen(function* () {
		const services = yield* Layer.build(layerSecretsMemory(Redacted.make('a root key')));
		const held = yield* Effect.gen(function* () {
			const vault = yield* Domain.Vault;
			const { among } = yield* SecretKeys;
			const sealed = Domain.Sealed(Schema.String);
			const box = yield* vault.seal(sealed, 'Mailbox/1', 'Quagmire');
			expect(JSON.stringify(box)).not.toContain('Quagmire');
			return {
				opened: Option.getOrNull(yield* vault.open(sealed, box)),
				known: yield* among(['Mailbox/1', 'Mailbox/2'])
			};
		}).pipe(Effect.provideContext(services));
		expect(held).toEqual({ opened: 'Quagmire', known: ['Mailbox/1'] });
	}).pipe(Effect.scoped, Effect.runPromise));
