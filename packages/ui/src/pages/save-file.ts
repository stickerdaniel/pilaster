import * as Effect from 'effect/Effect';

export const MARK = '\uFEFF';
export const END = '\r\n';

const KEPT_FOR = '1 minute';

export const save = (name: string, parts: readonly string[]) =>
	Effect.gen(function* () {
		const url = URL.createObjectURL(new Blob([...parts], { type: 'text/csv;charset=utf-8' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		yield* Effect.forkDetach(
			Effect.andThen(
				Effect.sleep(KEPT_FOR),
				Effect.sync(() => URL.revokeObjectURL(url))
			)
		);
	});
