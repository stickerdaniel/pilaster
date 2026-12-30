import * as Effect from 'effect/Effect';
import type { Download } from '#repo/core/internal';

export const UNOPENED = 'The file could not be opened. Try again.';

export const download = (address: string, id?: string) =>
	Effect.gen(function* () {
		const frame = document.createElement('iframe');
		frame.hidden = true;
		frame.setAttribute('sandbox', 'allow-downloads');
		frame.src = address;
		if (id) {
			document.getElementById(id)?.remove();
			frame.id = id;
		}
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

export const openDownload = ({ href, name }: Download) => {
	const unopened = name || 'The file';
	return Effect.suspend(() => {
		const address = new URL(href, location.href);
		return /^https?:$/.test(address.protocol)
			? Effect.map(download(address.href), (failure) => failure && unopened)
			: Effect.succeed(unopened);
	}).pipe(Effect.catchCause((cause) => Effect.as(Effect.logError(cause), unopened)));
};
