import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { input, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';

const stored = Effect.gen(function* () {
	const { client, open } = yield* openHall;
	const manual = { type: 'application/pdf', size: 900 };
	const picture = { type: 'image/png', size: 300 };
	const asked = { id: 'saw' } as const;
	const one = yield* client.RequestMachineFile({ ...asked, field: 'manual', ...manual });
	const other = yield* client.RequestMachineFile({ ...asked, field: 'pictures.file', ...picture });
	const file = { key: other.reply.key, name: 'front.png', ...picture };
	const record = {
		id: 'saw',
		name: 'Saw',
		manual: { key: one.reply.key, name: 'saw.pdf', ...manual },
		pictures: [{ id: 'p1', about: 'Front', file }]
	};
	const { commits: atLeast } = yield* client.CreateMachine(record);
	yield* client.MachineDetails({ id: 'saw' }, { atLeast });
	const kept = Effect.map(client.MachineDetails({ id: 'saw' }), (found) => found?.record);
	return { client, open, record, kept };
});

test('the page of a record names its files, and a changed form keeps them', () =>
	Effect.gen(function* () {
		const { open, record, kept } = yield* stored;
		const page = yield* open('/machines/saw');
		const told = page.root.all(HtmlLocator.role('definition')).map(Locator.textOf).join(' ');
		expect(told).toContain('saw.pdf');
		expect(told).toContain('front.png');
		expect(told).not.toContain(record.manual.key);
		const session = yield* open('/machines/saw/edit');
		yield* session.type(input('Name (optional)'), 'Band saw');
		yield* session.click(within(Locator.attr('data-at', 'line')));
		yield* session.answered;
		yield* session.type(input('About (optional)'), 'From the front');
		yield* session.press('Save');
		expect(yield* kept).toMatchObject({
			name: 'Band saw',
			manual: record.manual,
			pictures: [{ about: 'From the front', file: record.pictures[0]?.file }]
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a form makes a record without a file', () =>
	Effect.gen(function* () {
		const { client, open } = yield* openHall;
		const session = yield* open('/machines/new');
		yield* session.type(input('Name (optional)'), 'Drill');
		yield* session.press('Create machine');
		const { entries } = yield* client.MachinePage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		});
		expect(entries).toMatchObject([{ record: { name: 'Drill', manual: null, pictures: [] } }]);
	}).pipe(Effect.scoped, Effect.runPromise));
