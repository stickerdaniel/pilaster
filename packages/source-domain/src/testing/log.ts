import * as Cause from 'effect/Cause';
import * as Logger from 'effect/Logger';

export const writingTo = (lines: string[]) =>
	Logger.make(
		({ message, cause }) =>
			void lines.push([String(message), Cause.pretty(cause)].join('\n').trim())
	);
