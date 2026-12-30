import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import type { FileFailure, FileSource, Noun } from '#repo/core/internal';
import type { AnyFailure, Connection } from './connect.ts';

export interface FileCalls {
	readonly request: Domain.Command.Any;
	readonly upload: Domain.Query.Any;
	readonly open: Domain.Query.Any;
	readonly pictures?: Domain.Query.Any;
}

interface Refusal {
	readonly _tag: string;
	readonly text?: string;
	readonly by?: string;
	readonly reason?: string;
}

const textOf = ({ _tag, text, by, reason }: Refusal, { one }: Noun) => {
	if (text !== undefined) return text;
	if (_tag === 'RecordArchived')
		return `${by || 'Somebody'} archived this ${one}, so it takes no file.`;
	if (_tag === 'RecordMissing') return `This ${one} is gone.`;
	if (_tag === 'RecordIdRefused') return `This ${one} cannot take a file: ${reason}.`;
	return 'You do not have the right to put a file here.';
};

export const fileSourceOf = (
	{ ask, send }: Connection,
	{ request, upload, open, pictures }: FileCalls,
	noun: Noun
): FileSource => {
	const named = <A>(call: Effect.Effect<unknown, unknown>) =>
		Effect.mapError(call as Effect.Effect<A, AnyFailure>, (failure): FileFailure => {
			if (failure._tag === 'Rejected')
				return { _tag: 'Refused', text: textOf(failure.rejection, noun) };
			return failure._tag === 'Denied'
				? { _tag: 'Denied', error: failure.error }
				: { _tag: 'Unknown' };
		});
	return {
		announce: (file, { commandId }) => named(send(request, { ...file }, commandId)),
		upload: (file) => named(ask(upload, file)),
		open: (file) => named(ask(open, file)),
		...(pictures && { pictures: (asked) => named(ask(pictures, { pictures: asked })) })
	};
};
