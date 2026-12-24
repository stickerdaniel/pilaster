import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import {
	ActingPerson,
	CurrentPerson,
	holds,
	MayCreate,
	NotAllowed,
	SESSION,
	SessionEnded,
	tokenOf
} from './acting.ts';
import { Tables } from './tables.ts';

export class Sessions extends Context.Service<
	Sessions,
	{ readonly known: Set<string>; readonly ended: Set<string> }
>()('demo/Sessions') {
	static readonly layer = Layer.sync(Sessions, () => ({
		known: new Set<string>(),
		ended: new Set<string>()
	}));
}

export const endSessionsOf = (personId: string) =>
	Effect.map(Sessions, ({ known, ended }) => {
		for (const token of known) if (token.startsWith(tokenOf(personId, ''))) ended.add(token);
	});

const ActingPersonLive = Layer.effect(
	ActingPerson,
	Effect.gen(function* () {
		const { persons } = yield* Tables;
		const { known, ended } = yield* Sessions;
		return Effect.fn(function* (effect, { headers }) {
			const token = headers[SESSION] ?? '';
			const person = persons.get(token.split(':')[0] ?? '');
			if (!person || ended.has(token)) return yield* new SessionEnded();
			known.add(token);
			return yield* Effect.provideService(effect, CurrentPerson, person);
		});
	})
);

const MayCreateLive = Layer.succeed(
	MayCreate,
	Effect.fn(function* (effect) {
		if (!holds(yield* CurrentPerson)(MayCreate)) return yield* new NotAllowed();
		return yield* effect;
	})
);

export const GuardsLive = Layer.merge(ActingPersonLive, MayCreateLive);
