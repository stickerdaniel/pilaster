import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { Right } from '#repo/core';
import {
	ActingPerson,
	CurrentPerson,
	holds,
	MayChangeBookings,
	MayChangeRooms,
	MayCreate,
	MayListBookings,
	MayManageBookings,
	MayOpenRooms,
	NotAllowed,
	SESSION,
	SessionEnded,
	tokenOf
} from './acting.ts';
import { Records } from './records.ts';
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
			const id = token.split(':')[0] ?? '';
			const [person] = yield* persons.all({ where: { id } });
			if (!person || ended.has(token)) return yield* new SessionEnded();
			known.add(token);
			return yield* Effect.provideService(effect, CurrentPerson, person);
		});
	})
);

export const PeopleLive = Layer.effect(
	Records.People,
	Effect.map(Tables, ({ persons }) => ({
		now: (id: string) => Effect.map(persons.all({ where: { id } }), ([person]) => person)
	}))
);

const guarded = <A, E, R>(right: Right, effect: Effect.Effect<A, E, R>) =>
	Effect.flatMap(CurrentPerson, (person) =>
		Effect.flatMap(holds(person)(right) ? Effect.void : new NotAllowed(), () => effect)
	);

export const GuardsLive = Layer.mergeAll(
	ActingPersonLive,
	Layer.succeed(MayListBookings, (effect) => guarded(MayListBookings, effect)),
	Layer.succeed(MayCreate, (effect) => guarded(MayCreate, effect)),
	Layer.succeed(MayChangeBookings, (effect) => guarded(MayChangeBookings, effect)),
	Layer.succeed(MayManageBookings, (effect) => guarded(MayManageBookings, effect)),
	Layer.succeed(MayOpenRooms, (effect) => guarded(MayOpenRooms, effect)),
	Layer.succeed(MayChangeRooms, (effect) => guarded(MayChangeRooms, effect))
);
