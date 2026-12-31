import * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import type { Setup } from './aggregate.ts';
import { decisionOn, type Listed } from './origin.ts';
import { sightedOf, type Person } from './reader.ts';
import { FieldUnseen, RecordMissing, SecretClosed } from './refusals.ts';
import type { Revealing } from './secret-parts.ts';
import { SecretKeys } from './secret-service.ts';
import { isInSight, withheldFrom, type AnyRecord } from './sight.ts';
import type { RecordStore } from './store.ts';

interface States {
	readonly get: (id: string) => Effect.Effect<{ readonly record?: AnyRecord } | null>;
}

interface Sender {
	readonly send: (command: object) => Effect.Effect<unknown, RecordMissing | FieldUnseen>;
}

interface Asked {
	readonly id: string;
	readonly field: string;
}

type Declared = {
	readonly toLayer: (
		build: unknown
	) => Layer.Layer<never, never, RecordStore | Domain.Vault | SecretKeys>;
};

const TEXT = Domain.Sealed(Schema.String);
const GONE = 'The key of this value is gone, so nobody can open it. Save a new one.';
const CLOSED = 'The server cannot open this value now. Its log says why.';

export const secretsLive = (
	{ person: asking }: Setup<never, never>,
	listed: Listed,
	Secret: Revealing
) => {
	const { aggregate, readings } = listed.origin;
	const sighted = sightedOf(listed);
	const { aggregateName } = aggregate;
	const { ShowSecret } = readings!;
	return (Secret as unknown as Declared).toLayer(
		Effect.gen(function* () {
			const records = yield* aggregate as unknown as Context.Key<never, States>;
			const showing = yield* decisionOn(aggregate, ShowSecret) as unknown as Context.Key<
				never,
				Sender
			>;
			const vault = yield* Domain.Vault;
			const { hasRoot } = yield* SecretKeys;
			return Effect.fn(function* ({ id, field }: Asked) {
				const person = yield* asking as unknown as Effect.Effect<Person>;
				const record = (yield* records.get(id))?.record;
				if (!record || !isInSight(sighted, person, record)) return yield* new RecordMissing();
				if (withheldFrom(sighted, person, record).includes(field))
					return yield* new FieldUnseen({ field });
				const box = record[field];
				if (!box) return null;
				const text = yield* vault.open(TEXT, box as never).pipe(
					Effect.tapError((failure) =>
						Effect.logError(`Nobody can open ${field} of ${aggregateName} ${id}`, failure)
					),
					Effect.mapError(() => new SecretClosed({ text: CLOSED }))
				);
				if (Option.isNone(text))
					return yield* new SecretClosed({ text: (yield* hasRoot) ? GONE : CLOSED });
				yield* showing.send(
					new (ShowSecret as unknown as new (input: Asked) => object)({ id, field })
				);
				return Redacted.make(text.value);
			});
		})
	);
};
