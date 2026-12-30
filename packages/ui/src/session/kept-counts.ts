import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';

const Kept = Schema.fromJsonString(
	Schema.Tuple([
		Schema.String,
		Schema.String.check(Schema.isEndingWith('/CountRecords')),
		Schema.fromJsonString(Schema.Unknown)
	])
);
const Whole = Schema.Struct({
	filtered: Schema.Struct({
		search: Schema.Literal(''),
		filters: Schema.Record(Schema.String, Schema.Never)
	}),
	except: Schema.optionalKey(Schema.Never)
});
const keptIn = Schema.decodeUnknownOption(Kept);
const isWhole = Schema.is(Whole);

const isNarrowed = (key: string) => Option.exists(keptIn(key), ([, , args]) => !isWhole(args));

export const layerWithoutNarrowedCounts = Layer.effect(
	KeyValueStore.KeyValueStore,
	Effect.map(KeyValueStore.KeyValueStore, (store) =>
		KeyValueStore.KeyValueStore.of({
			...store,
			get: (key) => (isNarrowed(key) ? Effect.succeed(undefined) : store.get(key)),
			set: (key, value) => (isNarrowed(key) ? store.remove(key) : store.set(key, value))
		})
	)
);
