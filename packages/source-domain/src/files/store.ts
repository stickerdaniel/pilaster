import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { refuse } from '#repo/core/internal';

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

const SHOWN = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];

export const dispositionOf = ({ type, name }: Omit<NamedFile, 'key'>) =>
	`${SHOWN.includes(type) ? 'inline' : 'attachment'}; filename*=UTF-8''${escaped(name.toWellFormed())}`;

const segmentOf = (text: string) =>
	escaped(text).replace(/^\.+$/, (dots) => '%2E'.repeat(dots.length));

export const folderOf = (resource: string, id: string) => `${segmentOf(resource)}/${segmentOf(id)}`;

const LONGEST_KEY = 1024;
const SEGMENT = /^(?!\.{1,2}$)[^/\\\p{Cc}\p{Cs}]+$/u;
const TYPE = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;

const checkPath = (path: string) => {
	if (
		!path.split('/').every((segment) => SEGMENT.test(segment)) ||
		new TextEncoder().encode(path).length > LONGEST_KEY
	)
		refuse(
			`${JSON.stringify(path)} is no key for a file. A key has names with a slash between them, up to ${LONGEST_KEY} bytes, and none of the names is empty, "." or ".."`
		);
};

const checkType = (type: string) => {
	if (!TYPE.test(type)) refuse(`${JSON.stringify(type)} is no type of a file, such as "image/png"`);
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
		checkPath(key);
		checkType(type);
		checkSize(size);
	}, store.upload),
	open: after(({ key, type }) => {
		checkPath(key);
		checkType(type);
	}, store.open),
	head: after(checkPath, store.head),
	remove: after(checkPath, store.remove),
	removeFolder: after(checkPath, store.removeFolder)
});
