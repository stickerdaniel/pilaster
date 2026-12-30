import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { STATES, statesLayer, WORKS } from '../src/testing/run-states.ts';
import { runsWith } from '../src/testing/runs.ts';
import '../src/app.css';

mountAdmin(runsWith(statesLayer({ states: [...STATES, ...WORKS] })), {
	root: document.getElementById('app') ?? document.body,
	signIn: ChoosePerson,
	ended: SessionEnded
}).pipe(Layer.launch, Effect.runFork);
