import { PEOPLE } from '../../../examples/sales/src/session.ts';
import { answeredBy } from './answered-by.ts';

const SESSION = 'admin/session';

const [ada] = PEOPLE;
if (ada && localStorage.getItem(SESSION) === null)
	localStorage.setItem(SESSION, JSON.stringify({ person: ada, token: ada.id }));

globalThis.fetch = answeredBy(
	new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
	globalThis.fetch
);
await import('../../../examples/sales/src/main.ts');
