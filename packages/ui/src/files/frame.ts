import * as Effect from 'effect/Effect';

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
			const timings = new PerformanceObserver((list) => {
				if (list.getEntriesByName(frame.src).length > 0) fail();
			});
			const fail = () => {
				timings.disconnect();
				resume(Effect.succeed(UNOPENED));
			};
			timings.observe({ type: 'resource' });
			frame.onload = fail;
			frame.onerror = fail;
			document.body.append(frame);
			return Effect.sync(() => timings.disconnect());
		});
	}).pipe(Effect.timeoutOrElse({ duration: '1 minute', orElse: () => Effect.succeed('') }));

export const openDownload = (href: string) =>
	Effect.suspend(() => {
		const address = new URL(href, location.href);
		return /^https?:$/.test(address.protocol)
			? Effect.map(download(address.href), (failure) => !failure)
			: Effect.succeed(false);
	}).pipe(Effect.catchCause((cause) => Effect.as(Effect.logError(cause), false)));
