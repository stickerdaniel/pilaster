import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import { fileFieldFor, fileIn, type FileFailure, type StoredFile } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { untilAnswered } from '../action/run.ts';
import type { Drafts, Entry, Problem } from '../pages/entries.ts';
import type { Kit } from '../pages/kit.ts';
import { draftOfRows, keyOfPart, rowsIn } from '../pages/part-drafts.ts';
import { NO_RIGHT } from '../pages/refusals.ts';
import { queriesOf } from '../resource/resource-queries.ts';
import { sendFile, typeOf, UploadFailed } from './upload.ts';
import { UploadState, type Upload, type Uploads } from './uploads.ts';

const LOST = 'The connection was lost.';
const UNSENT = 'Try this file again, or remove it.';
const LONGEST_NAME = 255;

export const heldIn = (draft = ''): StoredFile | undefined =>
	draft === '' ? undefined : JSON.parse(draft);

const shortened = (name: string) => {
	if (name.length <= LONGEST_NAME) return name;
	const ending = /\.[^.]{1,20}$/.exec(name)?.[0] ?? '';
	return `${name.slice(0, LONGEST_NAME - ending.length)}${ending}`;
};

export const draftFor = (id: string, file: File) =>
	JSON.stringify({
		key: id,
		name: shortened(file.name.normalize()),
		type: typeOf(file),
		size: file.size
	} satisfies StoredFile);

export interface Place {
	readonly input: string;
	readonly key: string | undefined;
	readonly draft: string;
}

const isFile = ({ kind }: AnyBoundField) => kind === 'file';

const placesIn = (entries: readonly Entry[], drafts: Drafts): readonly Place[] =>
	entries.flatMap(({ field, lines }): readonly Place[] => {
		const { id } = field;
		const draft = drafts[id] ?? '';
		if (isFile(field)) return [{ input: id, key: undefined, draft }];
		const files = lines?.inner.filter((entry) => isFile(entry.field)) ?? [];
		if (files.length === 0) return [];
		return rowsIn(draft).flatMap((row) =>
			row.removed
				? []
				: files.map(({ field }) => ({
						input: id,
						key: keyOfPart(row.id, field.id),
						draft: row.drafts[field.id] ?? ''
					}))
		);
	});

const arrivedIn = (uploads: Uploads, draft: string) => {
	const held = heldIn(draft);
	const state = held && uploads[held.key]?.state;
	return state?._tag === 'There' ? JSON.stringify({ ...held, key: state.key }) : draft;
};

export const withArrived = (
	entries: readonly Entry[],
	drafts: Drafts,
	uploads: Uploads
): Drafts => {
	const next = entries.flatMap(({ field, lines }): ReadonlyArray<readonly [string, string]> => {
		const { id } = field;
		const draft = drafts[id] ?? '';
		if (isFile(field)) return [[id, arrivedIn(uploads, draft)]];
		const files = lines?.inner.filter((entry) => isFile(entry.field)) ?? [];
		if (files.length === 0) return [];
		const rows = rowsIn(draft);
		const settled = rows.map((row) => {
			const own = files.map(({ field }) => [
				field.id,
				arrivedIn(uploads, row.drafts[field.id] ?? '')
			]);
			const isSame = own.every(([id = '', draft]) => draft === (row.drafts[id] ?? ''));
			return isSame ? row : { ...row, drafts: { ...row.drafts, ...Object.fromEntries(own) } };
		});
		return settled.some((row, at) => row !== rows[at]) ? [[id, draftOfRows(settled)]] : [];
	});
	return { ...drafts, ...Object.fromEntries(next) };
};

export interface Unfinished extends Place {
	readonly id: string;
	readonly upload: Upload;
}

const unfinishedIn = (
	entries: readonly Entry[],
	drafts: Drafts,
	uploads: Uploads
): readonly Unfinished[] =>
	placesIn(entries, drafts).flatMap((place) => {
		const id = heldIn(place.draft)?.key ?? '';
		const upload = uploads[id];
		return upload && upload.state._tag !== 'There' ? [{ ...place, id, upload }] : [];
	});

export const onTheirWay = (entries: readonly Entry[], drafts: Drafts, uploads: Uploads) => {
	const running = unfinishedIn(entries, drafts, uploads).filter(
		({ upload }) => upload.state._tag !== 'Failed'
	);
	return [...new Map(running.map((each) => [each.id, each] as const)).values()];
};

export const unsentIn = (
	entries: readonly Entry[],
	drafts: Drafts,
	uploads: Uploads
): readonly Problem[] =>
	unfinishedIn(entries, drafts, uploads)
		.filter(({ upload }) => upload.state._tag === 'Failed')
		.map(({ input, key }) => ({
			inputs: [input],
			...(key !== undefined && { keys: [key] }),
			message: UNSENT
		}));

export const isUnsent = ({ message }: Problem) => message === UNSENT;

const leftOf = (running: readonly Unfinished[]) => {
	const times = running.map(({ upload: { file, state } }) => {
		if (state._tag !== 'Sending') return Infinity;
		return state.secondsLeft ?? (state.sent < file.size ? Infinity : 0);
	});
	const longest = Math.max(...times);
	if (longest === Infinity) return '';
	const minutes = Math.round(longest / 60);
	if (longest < 60) return ', less than a minute left';
	return `, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left`;
};

export const wayText = (
	entries: readonly Entry[],
	drafts: Drafts,
	uploads: Uploads,
	isAsked: boolean
) => {
	const running = onTheirWay(entries, drafts, uploads);
	const { length: failed } = unsentIn(entries, drafts, uploads);
	const [are, them] =
		running.length === 1 ? ['1 file is', 'it'] : [`${running.length} files are`, 'them'];
	return {
		way:
			running.length === 0
				? ''
				: `${are} on ${running.length === 1 ? 'its' : 'their'} way${leftOf(running)}. ${isAsked ? `Saving starts after ${them}.` : `Save waits for ${them}.`}`,
		failed:
			failed === 0
				? ''
				: `${failed} ${failed === 1 ? 'file' : 'files'} failed. Try ${failed === 1 ? 'it' : 'them'} again or remove ${failed === 1 ? 'it' : 'them'}.`
	};
};

export const failureText = (failure: FileFailure) => {
	if (failure._tag === 'Refused') return failure.text;
	return failure._tag === 'Denied' ? NO_RIGHT : LOST;
};

export const filesOf = ({ whole }: Pick<Kit, 'whole'>) => {
	const { Holds } = queriesOf(whole);
	const ask = <A>(
		call: (
			files: NonNullable<Effect.Success<Effect.Success<typeof Holds>>['source']['files']>
		) => Effect.Effect<A, FileFailure>
	) =>
		Effect.flatMap(Effect.flatten(Holds), ({ source: { files }, whileSignedIn }) =>
			files
				? whileSignedIn(untilAnswered(call(files)))
				: Effect.die(new Error(`The source of ${whole.resourceName} has no files`))
		);
	return { Holds: Effect.flatten(Holds), ask };
};

export const sending = (kit: Kit, record: string, { path, file }: Upload) => {
	const { ask } = filesOf(kit);
	let sent = 0;
	let key = '';
	const allow = Effect.gen(function* () {
		const commandId = SecureRandom.uuidV4Unsafe();
		const about = { id: record, field: path, type: typeOf(file), size: file.size };
		({ key } = yield* ask(({ announce }) => announce(about, { commandId })));
		return yield* ask(({ upload }) => upload({ id: record, key }));
	});
	return sendFile(file, allow).pipe(
		Stream.map((moved) => {
			({ sent } = moved);
			return UploadState.Sending(moved);
		}),
		Stream.concat(Stream.suspend(() => Stream.succeed(UploadState.There({ key })))),
		Stream.catch((failure) =>
			Stream.succeed(
				UploadState.Failed({
					sent,
					reason: failure instanceof UploadFailed ? failure.message : failureText(failure)
				})
			)
		)
	);
};

export const pathFor = ({ whole }: Pick<Kit, 'whole'>, path: string, { schema }: AnyBoundField) =>
	fileFieldFor(whole.schema, path, fileIn(schema)) ?? path;

export const foundIn = ({ whole }: Pick<Kit, 'whole'>, id: string) =>
	Effect.flatMap(filesOf({ whole }).Holds, ({ source, whileSignedIn }) =>
		Effect.map(
			Effect.orElseSucceed(whileSignedIn(untilAnswered(source.get(id))), Option.none),
			Option.getOrUndefined
		)
	);
