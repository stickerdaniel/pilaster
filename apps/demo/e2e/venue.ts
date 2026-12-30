import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openVenue } from '../src/testing/venue.ts';
import '../src/app.css';

type Venue = Effect.Success<typeof openVenue>;

const LOCATIONS = ['Annex', 'Courtyard', 'Gallery', 'Loft', 'Pavilion', 'Quay', 'Terrace'];

const handleOn = ({ gates, sent, addLocation }: Venue) => ({
	sent: () => sent.length,
	add: (id: string, name: string) => Effect.runPromise(addLocation(id, name)),
	close: (gate: keyof typeof gates) => Effect.runPromise(Latch.close(gates[gate])),
	open: (gate: keyof typeof gates) => Effect.runPromise(Latch.open(gates[gate]))
});

declare global {
	interface Window {
		venue: ReturnType<typeof handleOn>;
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const venue = yield* openVenue;
		for (const name of LOCATIONS) yield* venue.addLocation(name.toLowerCase(), name);
		yield* venue.addEvent('fair', 'Fair');
		window.venue = handleOn(venue);
		return mountAdmin(venue.views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
