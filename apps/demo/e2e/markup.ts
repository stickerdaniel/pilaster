import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { BrowserHost } from 'effect/ui/html';
import { fieldTypes } from '../../../packages/fields/src/registry.ts';
import { BookTable } from '../../../packages/fields/src/testing/books.ts';
import '../src/app.css';

await Promise.allSettled([document.fonts.load('1em Geist'), fieldTypes.markup.load?.()]);

const show = (texts: readonly string[]) =>
	BrowserHost.mount(
		BookTable,
		{ books: texts.map((blurb) => ({ blurb })), labels: {}, now: 0 },
		document.getElementById('app') ?? document.body
	).pipe(Layer.launch, Effect.runFork);

Object.assign(window, { show });
