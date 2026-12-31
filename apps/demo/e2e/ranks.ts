import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openRanks } from '../src/testing/ranks.ts';
import '../src/app.css';

type Opened = Effect.Success<ReturnType<typeof openRanks>>;

const handleOn = ({ moves, move, archive, sent, lower, searchView }: Opened) => ({
	sent,
	lower: () => Effect.runPromise(lower),
	searchView: (search: string) => Effect.runPromise(searchView(search)),
	hold: () => Effect.runPromise(Latch.close(moves)),
	release: () => Effect.runPromise(Latch.open(moves)),
	archive: (id: string) => Effect.runPromise(Effect.asVoid(archive(id))),
	move: (id: string, after: string | null, before: string | null) =>
		Effect.runPromise(Effect.asVoid(move(id, after, before)))
});

declare global {
	interface Window {
		ranks: ReturnType<typeof handleOn>;
	}
}

const asked = new URLSearchParams(location.search);
const songs = Number(asked.get('songs') ?? 5);
const albums = asked.getAll('album').map(Number);

const app = Layer.unwrap(
	Effect.gen(function* () {
		const ranks = yield* openRanks(songs, albums);
		window.ranks = handleOn(ranks);
		return mountAdmin(ranks.views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
