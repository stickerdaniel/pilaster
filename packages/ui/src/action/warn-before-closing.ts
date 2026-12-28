import { Subscription } from 'effect/ui';

export const warnBeforeClosing = Subscription.direct<null, never>(
	'warnBeforeClosing',
	[],
	null,
	() => {
		const listening = new AbortController();
		globalThis.window?.addEventListener('beforeunload', (event) => event.preventDefault(), {
			signal: listening.signal
		});
		return () => listening.abort();
	}
);
