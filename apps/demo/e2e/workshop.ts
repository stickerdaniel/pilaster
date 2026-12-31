import * as Effect from 'effect/Effect';
import { openWorkshop } from '../src/testing/workshop.ts';
import { launch, type Late } from './launch.ts';

type Opened = Effect.Success<typeof openWorkshop>;
const handleOn = ({ changeJob, archiveMachine }: Opened) => ({
	change: (changes: Parameters<typeof changeJob>[0]) => Effect.runPromise(changeJob(changes)),
	archive: (id: string) => Effect.runPromise(Effect.asVoid(archiveMachine(id)))
});

declare global {
	interface Window {
		workshop: Late<ReturnType<typeof handleOn>>;
	}
}

window.workshop = launch(openWorkshop, handleOn);
