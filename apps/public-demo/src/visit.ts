import { answeredBy } from './answered-by.ts';
import { goOnAs, isNew } from './visitor.ts';

if (isNew()) goOnAs('ada');

globalThis.fetch = answeredBy(
	new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
	globalThis.fetch
);
