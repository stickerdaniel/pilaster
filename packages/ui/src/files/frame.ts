import * as Effect from 'effect/Effect';
import type { Download } from '#repo/core/internal';

export const UNOPENED = 'The file could not be opened. Try again.';

export const download = (address: string) =>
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

const save = ({ href, name }: Download) =>
	Effect.sync(() => {
		const link = document.createElement('a');
		link.href = href;
		link.download = name;
		link.click();
		return true;
	});

export const openDownload = (file: Download) =>
	Effect.suspend(() => {
		const { origin, protocol } = new URL(file.href, location.href);
		if (origin === location.origin) return save(file);
		return protocol === 'https:' || protocol === 'http:'
			? Effect.map(download(file.href), (failure) => failure === '')
			: Effect.succeed(false);
	}).pipe(Effect.catchCause((cause) => Effect.as(Effect.logError(cause), false)));
