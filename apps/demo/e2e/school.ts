import * as Effect from 'effect/Effect';
import { openSchool } from '../src/testing/school.ts';
import { launch, type Late } from './launch.ts';

const handleOn = ({ stored }: Effect.Success<typeof openSchool>) => ({
	stored: (id: string) => Effect.runPromise(stored(id))
});

declare global {
	interface Window {
		school: Late<ReturnType<typeof handleOn>>;
	}
}

window.school = launch(openSchool, handleOn);
