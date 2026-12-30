import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { download } from '../files/frame.ts';
import { askForResult, CLOSED, NO_ANSWER } from './run-result.ts';

const BEGINS = '2 seconds';
const NO_FILE = 'The storage gave no file. Try again.';
const GONE = 'This file is no longer there.';

export const openResult = (id: string) =>
	Stream.unwrap(
		Effect.map(askForResult(id), (made) =>
			made?._tag === 'File'
				? Stream.merge(
						Stream.fromEffect(Effect.as(Effect.sleep(BEGINS), null)),
						Stream.fromEffect(
							Effect.map(download(made.address, `file-${id}`), (failure) => failure && NO_FILE)
						)
					)
				: Stream.succeed(
						made?._tag === 'Closed' ? CLOSED : made?._tag === 'Unread' ? NO_ANSWER : GONE
					)
		)
	);
