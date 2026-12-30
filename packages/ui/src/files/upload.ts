import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';

const SENTENCES = {
	Lost: 'The connection was lost.',
	Unreadable: 'The file could not be read. Choose it again.',
	Undrawn: 'This browser cannot read the picture. Choose another one.',
	Refused: 'The storage refused the file.',
	Taken: 'The storage has a file in this place already.',
	Late: 'The upload took too long.',
	Broken: 'The storage has a problem.'
};
type Reason = keyof typeof SENTENCES;

const REASONS: Readonly<Record<number, Reason>> = { 403: 'Refused', 408: 'Late', 412: 'Taken' };

export class UploadFailed extends Schema.TaggedError<UploadFailed>()('UploadFailed', {
	reason: Schema.Literals(['Lost', 'Unreadable', 'Undrawn', 'Refused', 'Taken', 'Late', 'Broken'])
}) {
	override get message() {
		return SENTENCES[this.reason];
	}
}

export interface AllowedUpload {
	readonly address: string;
	readonly headers: Readonly<Record<string, string>>;
}

export interface Sent {
	readonly sent: number;
	readonly secondsLeft: number | undefined;
}

export const typeOf = ({ type }: File) => type || 'application/octet-stream';

const AT_ONCE = 3;
const LONGEST_SILENCE = 60;
const turns = Semaphore.makeUnsafe(AT_ONCE);

const failed = (reason: Reason) => Effect.fail(new UploadFailed({ reason }));

const firstByte = (file: File) =>
	Effect.tryPromise({
		try: () => file.slice(0, 1).arrayBuffer(),
		catch: () => new UploadFailed({ reason: 'Unreadable' })
	});

const whyLost = (file: File) =>
	Effect.flatMap(firstByte(file), ({ byteLength }) =>
		failed(byteLength === 0 ? 'Unreadable' : 'Lost')
	);

const put = (
	file: File,
	{ address, headers }: AllowedUpload,
	report: (sent: Sent) => void
): Effect.Effect<void, UploadFailed> =>
	Effect.callback((resume) => {
		const request = new XMLHttpRequest();
		const started = performance.now();
		request.upload.onprogress = ({ loaded }) => {
			const sent = Math.max(0, Math.min(loaded, file.size - 1));
			const seconds = (performance.now() - started) / 1000;
			report({
				sent,
				secondsLeft: seconds < 1 || sent === 0 ? undefined : (seconds / sent) * (file.size - sent)
			});
		};
		request.onload = () => {
			const { status } = request;
			if (status < 200 || status > 299) return resume(failed(REASONS[status] ?? 'Broken'));
			report({ sent: file.size, secondsLeft: undefined });
			return resume(Effect.void);
		};
		request.onerror = () => resume(whyLost(file));
		request.open('PUT', address);
		for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
		request.send(file);
		return Effect.sync(() => request.abort());
	});

export const putWhileHeard = (
	file: File,
	allowed: AllowedUpload,
	report: (sent: Sent) => void
): Effect.Effect<void, UploadFailed> =>
	Effect.suspend(() => {
		let silent = 0;
		const whole = put(file, allowed, (sent) => {
			silent = 0;
			report(sent);
		});
		const silence = Effect.sleep('1 second').pipe(
			Effect.andThen(Effect.sync(() => (silent += 1))),
			Effect.repeat({ until: (seconds) => seconds >= LONGEST_SILENCE }),
			Effect.andThen(failed('Lost'))
		);
		return Effect.raceFirst(whole, silence);
	});

export const sendFile = <E, R>(
	file: File,
	allow: Effect.Effect<AllowedUpload, E, R>
): Stream.Stream<Sent, E | UploadFailed, R> =>
	Stream.callback(
		(queue) =>
			firstByte(file).pipe(
				Effect.andThen(allow),
				Effect.tap(() => Queue.offer(queue, { sent: 0, secondsLeft: undefined })),
				Effect.flatMap((allowed) =>
					putWhileHeard(file, allowed, (sent) => Queue.offerUnsafe(queue, sent))
				),
				turns.withPermit,
				Effect.andThen(Queue.end(queue))
			),
		{ bufferSize: 1, strategy: 'sliding' }
	);
