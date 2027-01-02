import * as Effect from 'effect/Effect';
import { openHarbour } from '../src/testing/harbour.ts';
import { launch, type Late } from './launch.ts';

const HOUR = 3_600_000;
const NINE = Date.UTC(2027, 0, 6, 9);

const opened = Effect.gen(function* () {
	const serve = yield* openHarbour;
	const first = yield* serve('first');
	for (const [index, name] of ['Gull', 'Tern'].entries())
		yield* first.client.CreateBoat({
			id: name.toLowerCase(),
			name,
			berth: index === 0 ? '' : 'North',
			crew: index * 2,
			note: '',
			permit: '',
			fee: 0,
			motto: { en: '', de: '' },
			legs: [],
			start: NINE + index * 2 * HOUR,
			end: NINE + (index * 2 + 1) * HOUR
		});
	yield* first.stop;
	return yield* serve('fields');
});

const handleOn = ({ client }: Effect.Success<typeof opened>) => ({
	boat: (id: string) =>
		Effect.runPromise(Effect.map(client.BoatDetails({ id }), (found) => found?.record))
});

declare global {
	interface Window {
		harbour: Late<ReturnType<typeof handleOn>>;
	}
}

window.harbour = launch(opened, handleOn);
