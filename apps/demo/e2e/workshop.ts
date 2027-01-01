import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { openWorkshop } from '../src/testing/workshop.ts';
import { launch, type Late } from './launch.ts';

type Opened = Effect.Success<typeof openWorkshop>;
const handleOn = ({
	changeJob,
	changeRental,
	storedJob,
	archiveMachine,
	answers,
	line,
	sent,
	asked
}: Opened) => ({
	change: (changes: Parameters<typeof changeJob>[0]) => Effect.runPromise(changeJob(changes)),
	changeRental: (changes: Parameters<typeof changeRental>[0]) =>
		Effect.runPromise(changeRental(changes)),
	archive: (id: string) => Effect.runPromise(Effect.asVoid(archiveMachine(id))),
	stored: () => Effect.runPromise(storedJob),
	hold: () => Effect.runPromise(Latch.close(answers)),
	answer: () => Effect.runPromise(Latch.open(answers)),
	lose: () => {
		line.isDown = true;
	},
	beforeSave: (changes: Parameters<typeof changeRental>[0]) => {
		line.before = Effect.andThen(Effect.orDie(changeRental(changes)), Latch.await(answers));
	},
	sent: () => [...sent],
	asked: () => [...asked]
});

declare global {
	interface Window {
		workshop: Late<ReturnType<typeof handleOn>>;
	}
}

window.workshop = launch(openWorkshop, handleOn);
