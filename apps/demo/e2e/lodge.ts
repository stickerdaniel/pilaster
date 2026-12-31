import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { openLodge } from '../src/testing/lodge.ts';
import { launch, type Late } from './launch.ts';

const GUESTS = [
	['Ada', 'Berlin', 'High Street', ''],
	['Bela', 'Berlin', 'High Street', ''],
	['Cleo', 'Berlin', 'Hidden Lane', 'private'],
	['Dora', 'Bern', 'Hill Road', ''],
	['Emil', 'Bern', 'Hill Road', ''],
	['Finn', 'Bergen', 'Hill Road', ''],
	['Gita', 'Oberberg', 'Harbour', ''],
	['Hugo', 'Paris', 'Harbour', '']
] as const;

type Lodge = Effect.Success<typeof openLodge>;

const handleOn = ({ client, choices, asked }: Lodge) => ({
	asked: () => [...asked],
	hold: () => Effect.runPromise(Latch.close(choices)),
	answer: () => Effect.runPromise(Latch.open(choices)),
	cityOf: (id: string) =>
		Effect.runPromise(Effect.map(client.GuestDetails({ id }), (found) => found?.record.city))
});

declare global {
	interface Window {
		lodge: Late<ReturnType<typeof handleOn>>;
	}
}

const filled = Effect.tap(
	openLodge,
	Effect.fnUntraced(function* ({ client }) {
		for (const [name, city, street, note] of GUESTS)
			yield* client.CreateGuest({ id: name.toLowerCase(), name, city, street, note });
	})
);

window.lodge = launch(filled, handleOn);
