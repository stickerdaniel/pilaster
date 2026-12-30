import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { PICTURE_TYPES, type StoredFile } from '#repo/core/internal';
import { Sessions } from '../session/sessions.ts';
import { failureText, filesOf, type Whole } from './source-files.ts';

const GONE = 'This file is no longer there.';
const UNOPENED = 'The file could not be opened. Try again.';

const download = (address: string) =>
	Effect.gen(function* () {
		const frame = document.createElement('iframe');
		frame.hidden = true;
		frame.src = address;
		yield* Effect.forkDetach(
			Effect.delay(
				Effect.sync(() => frame.remove()),
				'1 minute'
			)
		);
		return yield* Effect.callback<string>((resume) => {
			frame.onload = () => resume(Effect.succeed(UNOPENED));
			document.body.append(frame);
		});
	}).pipe(Effect.timeoutOrElse({ duration: '1 minute', orElse: () => Effect.succeed('') }));

const isPicture = (address: string) =>
	Effect.suspend(() => {
		const picture = new Image();
		picture.src = address;
		return Effect.sleep('50 millis').pipe(
			Effect.repeat({ until: () => picture.complete || picture.naturalWidth > 0 }),
			Effect.timeoutOption('1 minute'),
			Effect.map(() => picture.naturalWidth > 0),
			Effect.ensuring(Effect.sync(() => (picture.src = '')))
		);
	});

const openTab = () => {
	const tab = window.open('', '_blank');
	if (tab) tab.opener = null;
	return tab;
};

const sessionEnds = Effect.flatMap(Sessions, ({ state }) =>
	SubscriptionRef.changes(state).pipe(
		Stream.filter(({ ended }) => ended),
		Stream.runHead
	)
);

export const findFile = (kit: Whole, id: string, { key }: StoredFile) =>
	filesOf(kit)(({ open }) => open({ id, key })).pipe(
		Effect.map((found) =>
			found ? { address: found.address, failure: '' } : { address: '', failure: GONE }
		),
		Effect.catch((failure) => Effect.succeed({ address: '', failure: failureText(failure) }))
	);

export const saveFile = (kit: Whole, id: string, { key }: StoredFile) =>
	filesOf(kit)(({ open }) => open({ id, key, saves: true })).pipe(
		Effect.flatMap((found) => (found ? download(found.address) : Effect.succeed(GONE))),
		Effect.catch((failure) => Effect.succeed(failureText(failure)))
	);

export const openFile = (kit: Whole, id: string, { key, type }: StoredFile) =>
	Effect.suspend(() => {
		const find = filesOf(kit)(({ open }) => open({ id, key }));
		if (!PICTURE_TYPES.includes(type))
			return Effect.flatMap(find, (found) =>
				found ? download(found.address) : Effect.succeed(GONE)
			);
		let tab = openTab();
		if (!tab) return Effect.succeed(UNOPENED);
		const close = Effect.sync(() => {
			tab?.close();
			tab = null;
		});
		return Effect.gen(function* () {
			yield* Effect.forkChild(Effect.andThen(sessionEnds, close));
			const found = yield* find;
			if (!found) return GONE;
			if (!(yield* isPicture(found.address))) return UNOPENED;
			const shown = tab ?? openTab();
			tab = null;
			if (!shown) return UNOPENED;
			shown.location.replace(found.address);
			return '';
		}).pipe(Effect.ensuring(close));
	}).pipe(Effect.catch((failure) => Effect.succeed(failureText(failure))));
