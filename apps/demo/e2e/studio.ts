import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openHouse } from '../src/testing/studio.ts';
import '../src/app.css';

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
		house: ReturnType<typeof handleOn>;
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const house = yield* openHouse;
		yield* house.add();
		window.house = handleOn(house);
		return mountAdmin(house.views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
