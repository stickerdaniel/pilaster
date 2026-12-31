import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const MISTAKE = 'A choice needs at least one value with its label';
const DECLARES = "const { Choice } = await import('#repo/core'); Choice({});";

const LENS = `
const Schema = await import('effect/Schema');
const { refersTo, Lens, Panel, Resource } = await import('#repo/core');
const [listing, opening] = [{ key: 'May/list' }, { key: 'May/open' }];
const query = (queryName, ...middleware) => ({ kind: 'Query', queryName, middleware });
const Room = Schema.Struct({ id: Schema.String });
const Late = Lens('Late', {
	schema: Schema.Struct({ roomId: refersTo(() => Room)(Schema.String) }),
	reads: {
		list: query('LatePage', listing, opening),
		total: query('LateTotal', listing),
		lastPage: query('LateLast', listing, opening)
	},
	record: { of: Room, by: 'roomId' },
	list: [],
	sort: { by: 'roomId' }
});
const Rooms = Resource('Rooms', {
	schema: Room,
	right: { list: listing, record: opening },
	reads: {
		list: query('Page', listing, opening),
		total: query('Total', listing, opening),
		lastPage: query('Last', listing, opening),
		record: query('Record', listing, opening)
	},
	title: 'id',
	list: ['id'],
	detail: ['id'],
	lenses: [Late]
});
Panel('House', { serves: { commands: [] }, resources: [Rooms] });
`;
const LACKING = 'LateTotal does not carry the right May/open';

const declaredWith = (
	conditions: readonly string[],
	declares: string = DECLARES,
	mistake: string = MISTAKE
) =>
	promisify(execFile)(
		'node',
		[
			...conditions.map((condition) => `--conditions=${condition}`),
			'--input-type=module',
			'--eval',
			declares
		],
		{ cwd: join(import.meta.dirname, '..') }
	).then(
		() => 'declared',
		({ stderr }: { readonly stderr: string }) => (stderr.includes(mistake) ? mistake : stderr)
	);

test.each([
	['a server', []],
	['a server in production', ['production']],
	['a page in development', ['browser', 'development']],
	['a page of a bundler without a mode', ['browser']],
	['a worker in production', ['workerd', 'worker', 'browser', 'production']]
])('%s refuses a wrong declaration', async (_, conditions) => {
	expect(await declaredWith(conditions)).toBe(MISTAKE);
});

test('a page in production leaves the check of a declaration out', async () => {
	expect(await declaredWith(['browser', 'production'])).toBe('declared');
});

test.each([
	['a server', []],
	['a page in production', ['browser', 'production']]
])('%s refuses a lens with a query that lacks a right', async (_, conditions) => {
	expect(await declaredWith(conditions, LENS, LACKING)).toBe(LACKING);
});
