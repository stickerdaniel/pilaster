import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import type { Html } from 'effect/ui/html';
import {
	fileFieldFor,
	fileIn,
	pictureFieldsOf,
	type FileFailure,
	type StoredFile
} from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import type { Drafts, Entry, Problem } from '../pages/entries.ts';
import type { AnyRow, Kit } from '../pages/kit.ts';
import { draftOfRows, keyOfPart, rowsIn } from '../pages/part-drafts.ts';
import { failureText, filesOf } from './source-files.ts';
import { putWhileHeard, sendFile, typeOf, UploadFailed, type AllowedUpload } from './upload.ts';
import type { AsksSource, FormUploads, Starts, Upload, Uploads, UploadState } from './uploads.ts';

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

export interface FormState {
	readonly drafts: Drafts;
	readonly files: FormUploads;
	readonly problems: readonly Problem[];
	readonly row: AnyRow | null;
}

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
	{ drafts, files: { uploads } }: FormState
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

export const unfinishedIn = (
	entries: readonly Entry[],
	{ drafts, files: { uploads } }: FormState
) => {
	const running = new Map<string, Unfinished>();
	const unsent: Problem[] = [];
	for (const place of placesIn(entries, drafts)) {
		const id = heldIn(place.draft)?.key ?? '';
		const upload = uploads[id];
		if (!upload || upload.state._tag === 'There') continue;
		if (upload.state._tag !== 'Failed') running.set(id, { ...place, id, upload });
		else {
			const { input, key } = place;
			unsent.push({
				inputs: [input],
				...(key !== undefined && { keys: [key] }),
				message: UNSENT
			});
		}
	}
	return { running: [...running.values()], unsent };
};

export const isAsking = (entries: readonly Entry[], { files }: Pick<FormState, 'files'>) =>
	entries.some(({ field }) => files.asks.includes(field.id));

export const started = (
	{ row, files }: Pick<FormState, 'row' | 'files'>,
	input: string,
	starts: Starts
): FormUploads => {
	const others = files.asks.filter((id) => id !== input);
	if ('asks' in starts) return { ...files, asks: starts.asks ? [...others, input] : others };
	const all = 'id' in starts ? [starts] : starts;
	const waiting = all.map((each) => [each.id, { ...each, state: { _tag: 'Waiting' } }] as const);
	return {
		asks: others,
		uploads: { ...files.uploads, ...Object.fromEntries(waiting) },
		newId: files.newId ?? (row ? undefined : all[0]?.id)
	};
};

export const moved = (
	{ files, problems }: Pick<FormState, 'files' | 'problems'>,
	id: string,
	state: UploadState
) => {
	const upload = files.uploads[id];
	if (!upload) return {};
	const isAgain = state._tag === 'Waiting';
	return {
		files: { ...files, uploads: { ...files.uploads, [id]: { ...upload, state } } },
		problems: isAgain ? problems.filter(({ message }) => message !== UNSENT) : problems
	};
};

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

export const way = <Msg>(
	h: Html.H<Msg>,
	entries: readonly Entry[],
	{
		submits,
		stopped,
		...form
	}: FormState & { readonly submits: boolean; readonly stopped: boolean }
) => {
	const { running, unsent } = unfinishedIn(entries, form);
	const [are, them] =
		running.length === 1
			? ['1 file is on its', 'it']
			: [`${running.length} files are on their`, 'them'];
	const [failed, those] =
		unsent.length === 1 ? ['1 file', 'it'] : [`${unsent.length} files`, 'them'];
	const then = submits
		? `Saving will start after ${them}.`
		: stopped
			? 'You changed the form, so press Save again.'
			: `Save will wait for ${them}.`;
	const asks = submits && isAsking(entries, form);
	return (
		(asks || running.length + unsent.length > 0) &&
		h.div.key('files').children(
			h.p
				.class('text-muted-foreground tabular-nums empty:hidden')
				.attr('role', 'status')
				.children(
					running.length > 0
						? `${are} way${leftOf(running)}. ${then}`
						: asks && 'Saving will start after the picture.'
				),
			unsent.length > 0 &&
				h.p
					.class('text-destructive-text')
					.children(`${failed} failed. Try ${those} again or remove ${those}.`)
		)
	);
};

const sending = (
	kit: Kit,
	record: string,
	{ path, file }: Upload
): Stream.Stream<UploadState, never, AsksSource> => {
	const ask = filesOf(kit);
	let sent = 0;
	let key = '';
	const about = { id: record, field: path, type: typeOf(file), size: file.size };
	const allowed = (small?: number) =>
		Effect.gen(function* () {
			const commandId = SecureRandom.uuidV4Unsafe();
			const asked = { ...about, ...(small !== undefined && { small }) };
			({ key } = yield* ask(({ announce }) => announce(asked, { commandId })));
			return yield* ask(({ upload }) => upload({ id: record, key }));
		}).pipe(Effect.retry({ times: 1, while: ({ _tag }) => _tag === 'Refused' && key !== '' }));
	const withSmall: Effect.Effect<AllowedUpload, FileFailure | UploadFailed, AsksSource> =
		Effect.gen(function* () {
			const { smallCopyOf } = yield* Effect.tryPromise({
				try: () => import('./small-copy.ts'),
				catch: () => new UploadFailed({ reason: 'Lost' })
			});
			const copy = yield* smallCopyOf(file);
			const { small, ...whole } = yield* allowed(copy.size);
			if (small) yield* putWhileHeard(copy, small, () => undefined);
			return whole;
		});
	const isPicture = pictureFieldsOf(kit.whole.schema.fields).includes(path);
	return sendFile(file, isPicture ? withSmall : allowed()).pipe(
		Stream.map((moved) => {
			({ sent } = moved);
			return { _tag: 'Sending', ...moved } as const;
		}),
		Stream.concat(Stream.suspend(() => Stream.succeed({ _tag: 'There', key } as const))),
		Stream.catch((failure) =>
			Stream.succeed({
				_tag: 'Failed',
				sent,
				reason: failure instanceof UploadFailed ? failure.message : failureText(failure)
			} as const)
		)
	);
};

export const running = (kit: Kit, entries: readonly Entry[], form: FormState) => {
	const record = form.row?.record.id ?? form.files.newId ?? '';
	return unfinishedIn(entries, form).running.map(({ id, upload }) => ({
		id,
		states: Stream.suspend(() => sending(kit, record, upload))
	}));
};

export const pathFor = ({ whole }: Pick<Kit, 'whole'>, path: string, { schema }: AnyBoundField) =>
	fileFieldFor(whole.schema, path, fileIn(schema)) ?? path;
