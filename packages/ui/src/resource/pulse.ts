import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Query } from 'effect/ui';
import { Pulse } from '#repo/core/internal';
import { HereArgs } from './here.ts';
import { untilNextRound } from './waiting.ts';

const LATER = '30 seconds';
export const SOON = '2 seconds';

export class PanelUnread extends Schema.TaggedError<PanelUnread>()('PanelUnread', {}) {}

export const isRunning = (awaited: readonly string[] | null, runs: Pulse['runs']) => {
	if (!awaited) return false;
	const isOver = (id: string) => runs.some((run) => run.id === id && run.stands._tag === 'Ended');
	return !awaited.every(isOver) || !runs.every(({ id }) => isOver(id));
};

export class ReadPulse extends Query.Service<ReadPulse>()('ui/ReadPulse', {
	args: {
		awaited: Schema.NullOr(Schema.Array(Schema.String)),
		here: Schema.optional(HereArgs),
		desk: Schema.optionalKey(Schema.Boolean)
	},
	success: Schema.Struct({
		...Pulse.fields,
		asked: Schema.Number,
		counted: Schema.optionalKey(Schema.Number)
	}),
	error: PanelUnread,
	staleTime: 0,
	idleTimeToLive: 0,
	refetchInterval: (result, { awaited, desk }) => {
		if (AsyncResult.isFailure(result)) return awaited?.length ? SOON : LATER;
		const { runs, here, waiting, asked, counted } = result.value;
		if (isRunning(awaited, runs)) return SOON;
		return awaited || desk || here || waiting ? untilNextRound(asked, counted) : undefined;
	}
}) {}
