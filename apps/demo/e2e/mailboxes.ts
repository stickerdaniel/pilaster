import * as Effect from 'effect/Effect';
import { openPostWithoutCode } from '../src/testing/mailboxes.ts';
import { launch, type Late } from './launch.ts';

interface Post {
	readonly door: () => Promise<string | undefined>;
}

declare global {
	interface Window {
		post: Late<Post>;
	}
}

window.post = launch(openPostWithoutCode, ({ door }): Post => ({
	door: () => Effect.runPromise(door)
}));
