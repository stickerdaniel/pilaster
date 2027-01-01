import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { copyText, isCopied } from './copying.ts';

export const copyArriving = <E>(text: Effect.Effect<string, E>): Effect.Effect<boolean, E> =>
	Effect.suspend(() => {
		if (!navigator.clipboard) return Effect.succeed(false);
		if (typeof ClipboardItem === 'undefined') return Effect.flatMap(text, copyText);
		const { promise, resolve, reject } = Promise.withResolvers<Blob>();
		promise.catch(() => undefined);
		const write = async () =>
			navigator.clipboard.write([new ClipboardItem({ 'text/plain': promise })]);
		const writing = write();
		writing.catch(() => undefined);
		return text.pipe(
			Effect.onExit((exit) =>
				Effect.sync(() =>
					Exit.isSuccess(exit)
						? resolve(new Blob([exit.value], { type: 'text/plain' }))
						: reject(new Error('No text arrived'))
				)
			),
			Effect.andThen(isCopied(() => writing))
		);
	});
