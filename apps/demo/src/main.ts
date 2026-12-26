import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from './acting.ts';
import './app.css';
import { ChoosePerson } from './ChoosePerson.ts';
import { ApiUrl } from './connection.ts';
import { pages } from './pages.ts';

if (import.meta.env.DEV) Effect.runSync(pages.printShapes);

mountAdmin(pages, {
	root: document.getElementById('app') ?? document.body,
	signIn: ChoosePerson,
	ended: SessionEnded
}).pipe(
	Layer.provide(Layer.succeed(ApiUrl, `${location.origin}/api`)),
	Layer.launch,
	Effect.runFork
);
