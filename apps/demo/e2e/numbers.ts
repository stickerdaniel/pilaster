import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { ApiUrl } from '../src/connection.ts';
import { CARDS, numbersPages } from '../src/testing/numbers.ts';
import '../src/app.css';

mountAdmin(numbersPages(CARDS), {
	root: document.getElementById('app') ?? document.body,
	signIn: ChoosePerson,
	ended: SessionEnded
}).pipe(
	Layer.provide(Layer.succeed(ApiUrl, `${location.origin}/api`)),
	Layer.launch,
	Effect.runFork
);
