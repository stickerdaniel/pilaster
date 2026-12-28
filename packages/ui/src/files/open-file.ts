import * as Effect from 'effect/Effect';
import type { StoredFile } from '#repo/core/internal';
import type { Kit } from '../pages/kit.ts';
import { failureText, filesOf } from './source-files.ts';

const GONE = 'This file is no longer there.';
const BLOCKED = 'The file could not be opened. Try again.';
const IN_A_TAB = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];

const download = (address: string) =>
	Effect.gen(function* () {
		const frame = document.createElement('iframe');
		frame.hidden = true;
		frame.src = address;
		document.body.append(frame);
		yield* Effect.forkDetach(
			Effect.delay(
				Effect.sync(() => frame.remove()),
				'1 minute'
			)
		);
	});

export const openFile = (kit: Kit, id: string, { key, type }: StoredFile) =>
	Effect.suspend(() => {
		const tab = IN_A_TAB.includes(type) ? window.open('', '_blank') : undefined;
		if (tab === null) return Effect.succeed(BLOCKED);
		if (tab) tab.opener = null;
		return filesOf(kit)
			.ask(({ open }) => open({ id, key }))
			.pipe(
				Effect.flatMap((found) => {
					if (!found) return Effect.succeed(GONE);
					if (!tab) return Effect.as(download(found.address), '');
					tab.location.replace(found.address);
					return Effect.succeed('');
				}),
				Effect.catch((failure) => Effect.succeed(failureText(failure))),
				Effect.tap((failure) => Effect.sync(() => (failure === '' ? undefined : tab?.close()))),
				Effect.onInterrupt(() => Effect.sync(() => tab?.close()))
			);
	});
