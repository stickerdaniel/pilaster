import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { AnyAction, Viewer } from '#repo/core/internal';
import type { Actor } from './flat.ts';
import { listAsked } from './list-asked.ts';
import type { Listed } from './origin.ts';
import { ownLensIn, rightsOfOwn } from './own-rows.ts';
import { LensMissing } from './refusals.ts';
import {
	askedFields,
	IMPORT,
	knownRun,
	PilasterRunCanceled,
	PilasterRunIdTaken,
	PilasterRunMissing,
	PilasterRunNotYours,
	PilasterRunStarted,
	type Chosen,
	type ManyAction,
	type RunState
} from './run.ts';

export const jsonOf = (schema: Schema.Constraint) =>
	Schema.toCodecJson(schema as unknown as Schema.Codec<unknown>) as Schema.Codec<
		unknown,
		Schema.Json
	>;

export const codecOfChosen = ({ chosen }: Pick<ManyAction, 'chosen'>) =>
	jsonOf(chosen) as Schema.Codec<Chosen, Schema.Json>;

export const codecOfAsked = (action: AnyAction) => jsonOf(Schema.Struct(askedFields(action)));

interface Begins {
	readonly listed: Listed;
	readonly action: AnyAction;
	readonly chosen?: Schema.Codec<Chosen>;
}

export interface Read {
	readonly run: { readonly state: RunState; readonly record: (event: object) => object };
	readonly chosen?: ReadonlyArray<{ readonly state: RunState }>;
}

export interface Start {
	readonly [input: string]: unknown;
	readonly id: string;
	readonly chosen?: Chosen;
}

const checkChosen = Effect.fnUntraced(function* (
	{ listed }: Begins,
	{ chosen: [from] = [] }: Read,
	asked: Chosen,
	{ person, holds }: Asker
) {
	if ('run' in asked) {
		const made = knownRun(from?.state ?? null);
		const isMeant = made?.resource === listed.resourceName && made.action === IMPORT;
		if (made?.by.id !== person.id || !isMeant) return yield* new PilasterRunMissing();
	} else if (!('ids' in asked)) {
		const own = ownLensIn(listed, asked);
		if (own && !rightsOfOwn(own).every(holds)) return yield* new LensMissing({ lens: own.lensId });
		if (own) return;
		const now = yield* Clock.currentTimeMillis;
		yield* listAsked(listed.resource(), Struct.omit(asked, ['except']), { person, holds, now });
	}
});

interface Asker extends Pick<Viewer, 'holds'> {
	readonly person: Actor;
}

export const beginRun = Effect.fnUntraced(function* (
	begins: Begins,
	read: Read,
	start: Start,
	asker: Asker
) {
	const { listed, action, chosen } = begins;
	const { run } = read;
	const { id } = start;
	const { person } = asker;
	if (run.state !== null)
		return yield* knownRun(run.state)?.by.id === person.id
			? new PilasterRunIdTaken({ id })
			: new PilasterRunNotYours({ id });
	const asked = chosen && start.chosen;
	if (asked) yield* checkChosen(begins, read, asked, asker);
	return [
		run.record(
			new PilasterRunStarted({
				id,
				by: { id: person.id, name: person.name },
				resource: listed.resourceName,
				action: action.actionName,
				chosen: asked
					? yield* Effect.orDie(Schema.encodeEffect(codecOfChosen({ chosen }))(asked))
					: null,
				input: yield* Effect.orDie(
					Schema.encodeEffect(codecOfAsked(action))(
						Struct.pick(start, Object.keys(askedFields(action)))
					)
				)
			})
		)
	];
});

export const cancelRun = Effect.fnUntraced(function* (held: RunState, id: string, person: Actor) {
	const run = knownRun(held);
	if (run?.by.id !== person.id) return yield* new PilasterRunMissing();
	return run.canceled ? [] : [new PilasterRunCanceled({ id })];
});
