import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { openVenue } from '../src/testing/venue.ts';
import { launch, type Late } from './launch.ts';

type Venue = Effect.Success<typeof openVenue>;

const LOCATIONS = ['Annex', 'Courtyard', 'Gallery', 'Loft', 'Pavilion', 'Quay', 'Terrace'];

const handleOn = ({ gates, sent, addLocation, addRoom, client }: Venue) => ({
	sent: () => sent.length,
	add: (id: string, name: string, secret = false) =>
		Effect.runPromise(addLocation(id, name, secret)),
	addHalls: () =>
		Effect.runPromise(
			Effect.andThen(addRoom('hall', 'Hall', 'annex'), addRoom('namesake', 'Hall', 'loft'))
		),
	locationOf: async (id: string) =>
		(await Effect.runPromise(client.RoomDetails({ id })))?.record.locationId,
	archive: (id: string) => Effect.runPromise(client.ArchiveLocation({ id })),
	close: (gate: keyof typeof gates) => Effect.runPromise(Latch.close(gates[gate])),
	open: (gate: keyof typeof gates) => Effect.runPromise(Latch.open(gates[gate]))
});

declare global {
	interface Window {
		venue: Late<ReturnType<typeof handleOn>>;
	}
}

const filled = Effect.tap(
	openVenue,
	Effect.fnUntraced(function* ({ addLocation, addEvent }) {
		for (const name of LOCATIONS) yield* addLocation(name.toLowerCase(), name);
		yield* addEvent('fair', 'Fair');
	})
);

window.venue = launch(filled, handleOn);
