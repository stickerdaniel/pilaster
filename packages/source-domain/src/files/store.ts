import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { PICTURE_TYPES, refuse } from '#repo/core/internal';

export class FileStoreFailed extends Schema.TaggedError<FileStoreFailed>()('FileStoreFailed', {
	during: Schema.Literals(['start', 'upload', 'open', 'head', 'remove']),
	reason: Schema.String
}) {
	override get message() {
		return `The storage for files failed during "${this.during}": ${this.reason}`;
	}
}

export interface NewFile {
	readonly key: string;
	readonly type: string;
	readonly size: number;
}

export interface Upload {
	readonly address: Redacted.Redacted<string>;
	readonly headers: Readonly<Record<string, string>>;
}

export interface NamedFile {
	readonly key: string;
	readonly type: string;
	readonly name: string;
	readonly saves?: boolean | undefined;
}

export interface FileHead {
	readonly type: string;
	readonly size: number;
}

export class FileStore extends Context.Service<
	FileStore,
	{
		readonly upload: (file: NewFile) => Effect.Effect<Upload, FileStoreFailed>;
		readonly open: (file: NamedFile) => Effect.Effect<Redacted.Redacted<string>, FileStoreFailed>;
		readonly head: (key: string) => Effect.Effect<FileHead | null, FileStoreFailed>;
		readonly remove: (key: string) => Effect.Effect<void, FileStoreFailed>;
		readonly removeFolder: (folder: string) => Effect.Effect<void, FileStoreFailed>;
	}
>()('source-domain/FileStore') {}

export const UPLOAD_SECONDS = 5 * 60;
const WINDOW_SECONDS = 15 * 60;
export const OPEN_SECONDS = 2 * WINDOW_SECONDS;
export const CACHE_CONTROL = `private, max-age=${WINDOW_SECONDS}`;

export const windowOf = (now: number) => now - (now % (WINDOW_SECONDS * 1000));

export const headersOf = ({ type }: Pick<NewFile, 'type'>) => ({
	'content-type': type,
	'if-none-match': '*'
});

export const escaped = (text: string) =>
	encodeURIComponent(text).replace(
		/[!'()*]/g,
		(sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`
	);

export const dispositionOf = ({ type, name, saves }: Omit<NamedFile, 'key'>) =>
	`${PICTURE_TYPES.includes(type) && !saves ? 'inline' : 'attachment'}; filename*=UTF-8''${escaped(name.toWellFormed())}`;

const LONGEST_KEY = 700;
const LONGEST_NAME = 255;
const SEGMENT = /^(?!\.{1,2}$)[^/\\\p{Cc}\p{Cs}\uFFFE\uFFFF]+$/u;

const segmentsOf = (text: string) =>
	escaped(text)
		.replace(/.{250}(?=.)/g, '$&+/')
		.replace(/(?<=^|\/)\.{1,2}$/, (dots) => '%2E'.repeat(dots.length));

export const folderOf = (resource: string, id: string) =>
	`${segmentsOf(resource)}/${segmentsOf(id)}`;

const bytesIn = (text: string) => new TextEncoder().encode(text).length;
const holdsKeys = (folder: string) => bytesIn(`${folder}/`) < LONGEST_KEY;

const TYPE = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;

const hasNames = (path: string) =>
	path.split('/').every((name) => SEGMENT.test(name) && bytesIn(name) <= LONGEST_NAME);

export const isKey = (key: string) => hasNames(key) && bytesIn(key) <= LONGEST_KEY;
export const SMALL_TYPE = 'image/jpeg';
export const smallOf = (key: string) => `${key}.small`;
export const isType = (type: string) => TYPE.test(type);

const checkNames = (path: string) => {
	if (!hasNames(path))
		refuse(
			`${JSON.stringify(path)} is no key for a file. A key has names of up to ${LONGEST_NAME} bytes with a slash between them, and none of the names is empty, "." or ".."`
		);
};

const checkKey = (key: string) => {
	checkNames(key);
	if (!isKey(key))
		refuse(`${JSON.stringify(key)} is no key for a file. A key has up to ${LONGEST_KEY} bytes`);
};

const checkType = (type: string) => {
	if (!isType(type)) refuse(`${JSON.stringify(type)} is no type of a file, such as "image/png"`);
};

const checkSize = (size: number) => {
	if (!Number.isSafeInteger(size) || size < 0) refuse(`${size} is no size of a file in bytes`);
};

const after =
	<Asked, A>(
		check: (asked: Asked) => void,
		run: (asked: Asked) => Effect.Effect<A, FileStoreFailed>
	) =>
	(asked: Asked) =>
		Effect.suspend(() => {
			check(asked);
			return run(asked);
		});

export const checked = (store: FileStore['Service']): FileStore['Service'] => ({
	upload: after(({ key, type, size }) => {
		checkKey(key);
		checkType(type);
		checkSize(size);
	}, store.upload),
	open: after(({ key, type }) => {
		checkKey(key);
		checkType(type);
	}, store.open),
	head: after(checkKey, store.head),
	remove: after(checkKey, (key) => {
		const small = smallOf(key);
		return isKey(small)
			? Effect.andThen(store.remove(small), store.remove(key))
			: store.remove(key);
	}),
	removeFolder: after(checkNames, (folder) =>
		holdsKeys(folder) ? store.removeFolder(folder) : Effect.void
	)
});
