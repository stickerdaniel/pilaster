import type { Envelope } from '@alchemy.run/domain/Aggregate';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { fileFieldsOf, pictureFieldsOf } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { heldFilesIn } from './attaching.ts';
import type { FileParts } from './file-parts.ts';
import { FileStore, folderOf, SMALL_TYPE, smallOf, type NewFile } from './files/store.ts';
import { ASKED_WITHIN, SWEEP_AFTER } from './files/times.ts';
import type { Listed } from './origin.ts';
import { readerOf, type Log, type Person } from './reader.ts';
import { FileRefused } from './refusals.ts';
import type { RecordStore } from './store.ts';

interface Records {
	readonly get: (id: string) => Effect.Effect<unknown>;
	readonly schedule: (
		command: object,
		options: { readonly after: string; readonly commandId: string }
	) => Effect.Effect<unknown>;
}

interface Heard {
	readonly source: { readonly id: string };
	readonly event: { readonly _tag: string; readonly keys?: readonly string[] };
	readonly envelope: Envelope;
}

interface Asked {
	readonly id: string;
	readonly key: string;
}

type Declared = {
	readonly toLayer: (build: unknown) => Layer.Layer<never, never, RecordStore | FileStore>;
};

const TOO_LATE = 'This upload can no longer begin. Announce the file again.';

export const filesLive = <N extends string>(
	{ person: asking, holds }: Setup<never, never>,
	listed: Listed,
	{ Policy, Upload, Open, Pictures }: FileParts,
	log: Log<N>
) => {
	const { aggregate, attaching, sighted } = listed.origin;
	if (!attaching) return Layer.empty;
	const { aggregateName } = aggregate;
	const recordsOf = aggregate as unknown as Context.Key<never, Records>;
	const person = asking as unknown as Effect.Effect<Person>;
	const fields = new Set(fileFieldsOf(sighted.schema.fields).map(([field]) => field));
	const isIn = (id: string, key: string) => key.startsWith(`${folderOf(aggregateName, id)}/`);

	const upkeep = Effect.gen(function* () {
		const records = yield* recordsOf;
		const store = yield* FileStore;
		return ({ source: { id }, event: { keys }, envelope: { seq } }: Heard) =>
			Effect.gen(function* () {
				if (keys) return yield* Effect.forEach(keys, store.remove, { discard: true });
				const files = heldFilesIn(yield* records.get(id));
				if (files.some(({ field, unnamedSince }) => unnamedSince !== null && fields.has(field)))
					yield* records.schedule(new attaching.Sweep({ id }), {
						after: SWEEP_AFTER,
						commandId: `sweep ${seq}`
					});
			}).pipe(
				Effect.tapError((failure) =>
					Effect.logWarning(`Files of ${aggregateName} ${id} are still in the storage`, failure)
				),
				Effect.orDie
			);
	});

	const upload = Effect.gen(function* () {
		const records = yield* recordsOf;
		const store = yield* FileStore;
		const sending = (file: NewFile) =>
			Effect.map(Effect.orDie(store.upload(file)), ({ address, headers }) => ({
				address: Redacted.value(address),
				headers
			}));
		return ({ id, key }: Asked) =>
			Effect.gen(function* () {
				const { id: asker } = yield* person;
				const now = yield* Clock.currentTimeMillis;
				const file = heldFilesIn(yield* records.get(id)).find((each) => each.key === key);
				const isOpen =
					file?.askedAt != null && file.by === asker && now - file.askedAt <= ASKED_WITHIN;
				if (!isOpen) return yield* new FileRefused({ field: '', text: TOO_LATE });
				const { type, size, small } = file;
				return {
					...(yield* sending({ key, type, size })),
					...(small !== undefined && {
						small: yield* sending({ key: smallOf(key), type: SMALL_TYPE, size: small })
					})
				};
			});
	});

	const open = Effect.gen(function* () {
		const store = yield* FileStore;
		const { file: fileOf } = yield* readerOf({ holds }, listed, log);
		return ({ id, key, saves }: Asked & { readonly saves?: boolean }) =>
			Effect.gen(function* () {
				if (!isIn(id, key)) return null;
				const file = yield* Effect.orDie(fileOf(yield* person, { id, key }));
				if (!file) return null;
				const { name, type, size } = file;
				const address = yield* Effect.orDie(store.open({ key, type, name, saves }));
				return { address: Redacted.value(address), name, type, size };
			});
	});

	const pictures = Effect.gen(function* () {
		const store = yield* FileStore;
		const { pictures: picturesOf } = yield* readerOf({ holds }, listed, log);
		return ({ pictures: asked }: { readonly pictures: readonly Asked[] }) =>
			Effect.gen(function* () {
				const own = asked.filter(({ id, key }) => isIn(id, key));
				const seen = yield* Effect.orDie(picturesOf(yield* person, own));
				return yield* Effect.forEach(
					seen,
					({ key, name }) =>
						Effect.map(
							Effect.orDie(store.open({ key: smallOf(key), type: SMALL_TYPE, name })),
							(address) => ({ key, address: Redacted.value(address) })
						),
					{ concurrency: 'unbounded' }
				);
			});
	});

	const live = (declared: unknown, build: unknown) => (declared as Declared).toLayer(build);
	return Layer.mergeAll(
		live(Policy, upkeep),
		live(Upload, upload),
		live(Open, open),
		pictureFieldsOf(sighted.schema.fields).length > 0 ? live(Pictures, pictures) : Layer.empty
	);
};
