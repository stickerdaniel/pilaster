import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openCampus } from '../src/testing/campus.ts';
import '../src/app.css';

declare global {
	interface Window {
		closeRoom: (id: string) => Promise<void>;
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const { views, close } = yield* openCampus;
		window.closeRoom = (id) => Effect.runPromise(Effect.asVoid(close(id)));
		return mountAdmin(views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
