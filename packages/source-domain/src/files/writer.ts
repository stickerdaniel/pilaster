import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as FileSystem from 'effect/FileSystem';
import type * as Path from 'effect/Path';
import type { PlatformError } from 'effect/PlatformError';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Sink from 'effect/Sink';
import * as Stream from 'effect/Stream';
import { refuse } from '#repo/core/internal';
import {
	CACHE_CONTROL,
	escaped,
	isKey,
	isType,
	type FileStoreFailed,
	type NamedFile
} from './store.ts';
import { codeOf, elementsIn, textIn, within } from './xml.ts';

export class StorageAway extends Schema.TaggedError<StorageAway>()('StorageAway', {
	reason: Schema.String
}) {
	override get message() {
		return `The storage for files is away: ${this.reason}`;
	}
}

export class StorageRefused extends Schema.TaggedError<StorageRefused>()('StorageRefused', {
	reason: Schema.String,
	cause: Schema.optionalKey(Schema.Defect())
}) {
	override get message() {
		return `The storage for files refused: ${this.reason}`;
	}
}

type Failed = StorageAway | StorageRefused;

export interface WrittenFile<E, R> {
	readonly key: string;
	readonly type: string;
	readonly content: Stream.Stream<Uint8Array, E, R>;
}

export class FileWriter extends Context.Service<
	FileWriter,
	{
		readonly write: <E, R>(file: WrittenFile<E, R>) => Effect.Effect<number, E | Failed, R>;
		readonly open: (file: NamedFile) => Effect.Effect<Redacted.Redacted<string>, Failed>;
		readonly remove: (key: string) => Effect.Effect<void, Failed>;
	}
>()('source-domain/FileWriter') {}

const PART = 8 * 1024 * 1024;
const LINK_SECONDS = 15 * 60;

const attached = (name: string) => `attachment; filename*=UTF-8''${escaped(name.toWellFormed())}`;

const check = ({ key, type }: { readonly key: string; readonly type?: string }) => {
	if (!isKey(key)) refuse(`${JSON.stringify(key)} is no key for a file`);
	if (type !== undefined && !isType(type))
		refuse(`${JSON.stringify(type)} is no type of a file, such as "text/csv"`);
};

const checked = ({ write, open, remove }: FileWriter['Service']): FileWriter['Service'] => ({
	write: (file) =>
		Effect.andThen(
			Effect.sync(() => check(file)),
			write(file)
		),
	open: (file) =>
		Effect.andThen(
			Effect.sync(() => check(file)),
			open(file)
		),
	remove: (key) =>
		Effect.andThen(
			Effect.sync(() => check({ key })),
			remove(key)
		)
});

const joined = (chunks: readonly Uint8Array[], size: number) => {
	const all = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.length;
	}
	return all;
};

const partsOf = <E, R>(content: Stream.Stream<Uint8Array, E, R>) =>
	Stream.suspend(() => {
		let held: Uint8Array[] = [];
		let size = 0;
		const cut = (chunk: Uint8Array) => {
			const parts: Uint8Array[] = [];
			let rest = chunk;
			while (size + rest.length >= PART) {
				const taken = rest.subarray(0, PART - size);
				parts.push(joined([...held, taken], PART));
				rest = rest.subarray(taken.length);
				[held, size] = [[], 0];
			}
			if (rest.length > 0) held.push(rest);
			size += rest.length;
			return parts;
		};
		return Stream.concat(
			Stream.flatMap(Stream.chunks(content), (chunks) => Stream.fromIterable(chunks.flatMap(cut))),
			Stream.suspend(() => (size > 0 ? Stream.make(joined(held, size)) : Stream.empty))
		);
	});

interface Asked {
	readonly method: 'GET' | 'PUT' | 'POST' | 'DELETE';
	readonly key: string;
	readonly query?: Readonly<Record<string, string>>;
	readonly type?: string;
	readonly body?: Uint8Array;
}

interface Answered {
	readonly status: number;
	readonly headers: Readonly<Record<string, string | undefined>>;
	readonly text: string;
}

interface Bucket {
	readonly ask: (
		during: 'upload' | 'remove',
		asked: Asked
	) => Effect.Effect<Answered, FileStoreFailed>;
	readonly sign: (
		during: 'open',
		asked: {
			readonly method: 'GET';
			readonly key: string;
			readonly seconds: number;
			readonly query: Readonly<Record<string, string>>;
		}
	) => Effect.Effect<string, FileStoreFailed>;
}

const NOT_NOW = [408, 409, 429];
const AWAY_CODES = ['NoSuchUpload', 'RequestTimeout'];
const NOT_IMPLEMENTED = 501;
const NAMESPACE = 'http://s3.amazonaws.com/doc/2006-03-01/';

const awayWith = ({ reason }: FileStoreFailed) => new StorageAway({ reason });

const refusedBy = (status: number, code: string | undefined) => {
	const reason = `it answers ${[status, ...(code ? [code] : [])].join(' ')}`;
	const isAway =
		NOT_NOW.includes(status) ||
		(status >= 500 && status !== NOT_IMPLEMENTED) ||
		(code !== undefined && AWAY_CODES.includes(code));
	return isAway ? new StorageAway({ reason }) : new StorageRefused({ reason });
};

export const bucketWriter = ({ ask, sign }: Bucket): FileWriter['Service'] => {
	const asking = Effect.fnUntraced(function* (
		during: 'upload' | 'remove',
		asked: Asked,
		isGoneBy?: 'NoSuchUpload' | 'NoSuchKey'
	) {
		const answer = yield* Effect.mapError(ask(during, asked), awayWith);
		const code = yield* codeOf(answer.text);
		if (isGoneBy !== undefined && code === isGoneBy) return answer;
		if (answer.status >= 300 || code !== undefined)
			return yield* refusedBy(answer.status < 300 ? 500 : answer.status, code);
		return answer;
	});

	const abort = (key: string, uploadId: string) =>
		asking('remove', { method: 'DELETE', key, query: { uploadId } }, 'NoSuchUpload');

	const abortLeft = Effect.fnUntraced(function* (key: string) {
		const query = { uploads: '', prefix: key };
		const { text } = yield* asking('remove', { method: 'GET', key: '', query });
		const [list] = yield* elementsIn(text, 'ListMultipartUploadsResult').pipe(
			Effect.orElseSucceed(() => [])
		);
		if (!list) return yield* new StorageRefused({ reason: 'it answers with no list of uploads' });
		yield* Effect.forEach(
			within(list, 'Upload').filter((upload) => textIn(upload, 'Key') === key),
			(upload) => abort(key, textIn(upload, 'UploadId')),
			{ discard: true }
		);
	});

	const inParts = Effect.fnUntraced(function* <E, R>(
		{ key, type }: Pick<WrittenFile<E, R>, 'key' | 'type'>,
		parts: Stream.Stream<Uint8Array, E, R>
	) {
		const begun = yield* asking('upload', { method: 'POST', key, query: { uploads: '' }, type });
		const [upload] = yield* Effect.orElseSucceed(
			elementsIn(begun.text, 'InitiateMultipartUploadResult'),
			() => []
		);
		const uploadId = textIn(upload, 'UploadId');
		if (uploadId === '') return yield* new StorageRefused({ reason: 'it begins no upload' });
		const tags: string[] = [];
		let size = 0;
		const send = Effect.fnUntraced(function* (body: Uint8Array) {
			const query = { partNumber: String(tags.length + 1), uploadId };
			const { headers } = yield* asking('upload', { method: 'PUT', key, query, body });
			tags.push(headers['etag'] ?? '');
			size += body.length;
		});
		yield* Stream.runForEach(parts, send).pipe(
			Effect.andThen(
				Effect.suspend(() => {
					const list = tags.map(
						(tag, at) =>
							`<Part><PartNumber>${at + 1}</PartNumber><ETag>${tag.replaceAll('&', '&amp;')}</ETag></Part>`
					);
					const body = `<CompleteMultipartUpload xmlns="${NAMESPACE}">${list.join('')}</CompleteMultipartUpload>`;
					return asking('upload', {
						method: 'POST',
						key,
						query: { uploadId },
						body: new TextEncoder().encode(body)
					});
				})
			),
			Effect.onError(() =>
				Effect.ignore(Effect.timeout(Effect.interruptible(abort(key, uploadId)), '2 seconds'))
			)
		);
		return size;
	});

	return checked({
		write: ({ key, type, content }) =>
			Effect.gen(function* () {
				yield* abortLeft(key);
				const [first, rest] = yield* Stream.peel(partsOf(content), Sink.take(2));
				if (first.length === 2)
					return yield* inParts({ key, type }, Stream.concat(Stream.fromIterable(first), rest));
				const body = first[0] ?? new Uint8Array();
				yield* asking('upload', { method: 'PUT', key, type, body });
				return body.length;
			}).pipe(Effect.scoped),
		open: ({ key, type, name }) =>
			sign('open', {
				method: 'GET',
				key,
				seconds: LINK_SECONDS,
				query: {
					'response-cache-control': CACHE_CONTROL,
					'response-content-encoding': 'identity',
					'response-content-disposition': attached(name),
					'response-content-type': type
				}
			}).pipe(
				Effect.map((address) => Redacted.make(address)),
				Effect.mapError(awayWith)
			),
		remove: Effect.fnUntraced(function* (key) {
			yield* abortLeft(key);
			yield* asking('remove', { method: 'DELETE', key }, 'NoSuchKey');
		})
	});
};

interface Folder {
	readonly files: FileSystem.FileSystem;
	readonly paths: Path.Path;
	readonly arriving: string;
	readonly pathsOf: (key: string) => { readonly content: string; readonly type: string };
	readonly alone: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
	readonly addressFor: (permit: {
		readonly _tag: 'Open';
		readonly key: string;
		readonly type: string;
		readonly disposition: string;
		readonly until: number;
	}) => Effect.Effect<Redacted.Redacted<string>>;
	readonly remove: (key: string) => Effect.Effect<void, FileStoreFailed>;
}

const failedAt = (cause: PlatformError) =>
	cause.reason._tag === 'PermissionDenied'
		? new StorageRefused({ reason: cause.reason._tag, cause })
		: new StorageAway({ reason: cause.message });

export const folderWriter = (folder: Folder): FileWriter['Service'] => {
	const { files, paths, arriving, pathsOf, alone, addressFor, remove } = folder;
	const publish = Effect.fnUntraced(function* (key: string, type: string, arrived: string) {
		const at = pathsOf(key);
		for (const path of [at.content, at.type])
			yield* files.makeDirectory(paths.dirname(path), { recursive: true });
		yield* files.writeFileString(at.type, type);
		yield* files.rename(arrived, at.content);
	}, alone);
	return checked({
		write: ({ key, type, content }) =>
			Effect.gen(function* () {
				const directory = yield* Effect.mapError(
					files.makeTempDirectoryScoped({ directory: arriving }),
					failedAt
				);
				const arrived = paths.join(directory, 'content');
				let size = 0;
				const counted = Stream.tap(content, (chunk) =>
					Effect.sync(() => void (size += chunk.length))
				);
				yield* Stream.run(counted, Sink.mapError(files.sink(arrived), failedAt));
				yield* Effect.mapError(publish(key, type, arrived), failedAt);
				return size;
			}).pipe(Effect.scoped),
		open: ({ key, type, name }) =>
			Effect.flatMap(Clock.currentTimeMillis, (now) =>
				addressFor({
					_tag: 'Open',
					key,
					type,
					disposition: attached(name),
					until: now + LINK_SECONDS * 1000
				})
			),
		remove: (key) => Effect.mapError(remove(key), awayWith)
	});
};
