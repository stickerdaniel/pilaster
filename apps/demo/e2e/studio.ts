import * as Effect from 'effect/Effect';
import { openHouse } from '../src/testing/studio.ts';
import { launch, type Late } from './launch.ts';

type House = Effect.Success<typeof openHouse>;
type Change = Parameters<House['change']>;

const handleOn = ({ client, change, found }: House) => ({
	change: (...given: Change) => Effect.runPromise(change(...given)),
	archive: () => Effect.runPromise(client.ArchiveStudio({ id: 's' })),
	archiveCorridor: (id: string) => Effect.runPromise(client.ArchiveCorridor({ id })),
	stored: () => Effect.runPromise(Effect.map(found(), ({ record }) => record))
});

declare global {
	interface Window {
		house: Late<ReturnType<typeof handleOn>>;
	}
}

window.house = launch(
	Effect.tap(openHouse, (house) => house.add()),
	handleOn
);
