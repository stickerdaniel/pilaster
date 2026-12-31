import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openEvents } from '../src/testing/events.ts';
import '../src/app.css';

type Opened = Effect.Success<typeof openEvents>;

declare global {
	interface Window {
		events: {
			change: (...change: Parameters<Opened['change']>) => Promise<void>;
			stored: (id: string) => Promise<object | undefined>;
			holdSaves: () => void;
			releaseSaves: () => void;
		};
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const { views, change, stored, saving } = yield* openEvents;
		window.events = {
			change: (...sent) => Effect.runPromise(change(...sent)),
			stored: (id) => Effect.runPromise(stored(id)),
			holdSaves: () => void saving.closeUnsafe(),
			releaseSaves: () => void saving.openUnsafe()
		};
		return mountAdmin(views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
