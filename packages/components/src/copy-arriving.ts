import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { beginCopy, type CopyAnswer, isCopied, laterCopy, writeText } from './copying.ts';

const begun = () => {
	const { promise, resolve, reject } = Promise.withResolvers<Blob>();
	promise.catch(() => undefined);
	const write = async () =>
		navigator.clipboard.write([new ClipboardItem({ 'text/plain': promise })]);
	const writing = write();
	writing.catch(() => undefined);
	return <E>(text: Effect.Effect<string, E>) =>
		text.pipe(
			Effect.onExit((exit) =>
				Effect.sync(() =>
					Exit.isSuccess(exit)
						? resolve(new Blob([exit.value], { type: 'text/plain' }))
						: reject(new Error('No text arrived'))
				)
			),
			Effect.andThen(isCopied(() => writing))
		);
};

export const copyArriving = <E>(
	text: Effect.Effect<string, E>
): Effect.Effect<typeof CopyAnswer.Type, E> =>
	Effect.suspend(() => {
		if (!navigator.clipboard) return Effect.succeed('failed');
		beginCopy();
		const copied =
			typeof ClipboardItem === 'undefined' ? Effect.flatMap(text, writeText) : begun()(text);
		return Effect.raceFirst(
			Effect.map(copied, (is) => (is ? 'copied' : 'failed')),
			laterCopy
		);
	});
