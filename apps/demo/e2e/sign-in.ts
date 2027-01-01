import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { emailSignIn, mountAdmin, SignInRefused } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { openLodge } from '../src/testing/lodge.ts';
import '../src/app.css';

const title = new URLSearchParams(location.search).get('title') ?? 'Lodge';
const signIn = emailSignIn(() => Effect.fail(new SignInRefused()));

const app = Effect.map(openLodge, ({ views }) =>
	mountAdmin(
		{ ...views, title },
		{ root: document.getElementById('app') ?? document.body, signIn, ended: SessionEnded }
	)
);

Effect.runFork(Layer.launch(Layer.unwrap(app)));
