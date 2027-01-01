import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import '../src/app.css';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { ApiUrl } from '../src/connection.ts';
import { DemoSources, pagesFrom } from '../src/pages.ts';

mountAdmin(pagesFrom(DemoSources, '/admin'), {
	root: document.getElementById('app') ?? document.body,
	signIn: ChoosePerson,
	ended: SessionEnded
}).pipe(
	Layer.provide(Layer.succeed(ApiUrl, `${location.origin}/api`)),
	Layer.launch,
	Effect.runFork
);
