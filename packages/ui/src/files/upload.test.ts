import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { afterEach, expect, test, vi } from 'vitest';
import { sendFile } from './upload.ts';

afterEach(() => vi.unstubAllGlobals());

const STEP = 1000;
const STEPS = 200;

const storage = (end: (request: { onload: () => void; onerror: () => void }) => void) => {
	class Request {
		status = 200;
		upload: { onprogress?: (event: { loaded: number }) => void } = {};
		onload = () => {};
		onerror = () => {};
		open() {}
		abort() {}
		send() {
			setTimeout(() => {
				for (let step = 1; step <= STEPS; step++) this.upload.onprogress?.({ loaded: step * STEP });
				end(this);
			});
		}
	}
	vi.stubGlobal('XMLHttpRequest', Request);
};

const drawn = async (size: number) => {
	const steps: number[] = [];
	const file = new File([new Uint8Array(size)], 'sheet.pdf');
	const end = await sendFile(file, Effect.succeed({ address: '/', headers: {} })).pipe(
		Stream.runForEach(({ sent }) =>
			Effect.andThen(
				Effect.sync(() => steps.push(sent)),
				Effect.sleep(1)
			)
		),
		Effect.match({ onSuccess: () => 'There', onFailure: ({ message }) => message }),
		Effect.runPromise
	);
	return { steps, end };
};

test('a page that falls behind says at once that the connection was lost', async () => {
	storage((request) => request.onerror());
	const size = 2 * STEPS * STEP;
	expect(await drawn(size)).toEqual({
		steps: [0, STEPS * STEP],
		end: 'The connection was lost.'
	});
});

test('a page that falls behind ends with the whole file', async () => {
	storage((request) => request.onload());
	const size = STEPS * STEP;
	expect(await drawn(size)).toEqual({ steps: [0, size], end: 'There' });
});
