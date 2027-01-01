import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { alert, input, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import { startDemo } from './testing/server.ts';
import { placeFor, pdf, png, stubUploads } from './testing/uploads.ts';

type Hall = Effect.Success<typeof openHall>;
type Session = Effect.Success<ReturnType<Hall['open']>>;
type Opened = Effect.Success<ReturnType<typeof visit>>;

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const manual = placeFor('Manual (optional)');
const recordsOf = ({ client }: Hall) =>
	Effect.map(
		client.MachinePage({
			search: '',
			filters: {},
			sort: { by: 'id', descending: false },
			take: 25,
			after: null
		}),
		({ entries }) => entries.map(({ record }) => record)
	);
const recordsIn = (hall: Hall, count: number) =>
	recordsOf(hall).pipe(
		Effect.repeat({
			until: ({ length }) => length === count,
			schedule: Schedule.spaced('5 millis')
		}),
		Effect.timeout('10 seconds')
	);
const textsIn = (session: Opened, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const said = (session: Opened) => textsIn(session, alert);
const eventually = (session: Opened, isTrue: () => boolean) =>
	session.until(
		Effect.asVoid(
			Effect.repeat(
				Effect.promise(() => pause(2)),
				{ until: () => isTrue() }
			)
		)
	);
const passes = (session: Opened, isTrue: () => boolean) =>
	Effect.repeat(session.wait('1 second'), { until: () => isTrue(), times: 60 });
const statuses = (session: Opened) =>
	textsIn(session, HtmlLocator.role('status')).filter((text) => text !== '');
const asked = (session: Opened) => textsIn(session, HtmlLocator.role('alertdialog')).join();
const comesBack = (session: Opened) =>
	session
		.setVisible(false)
		.pipe(Effect.andThen(session.setVisible(true)), Effect.andThen(session.answered));
const isOpen = (session: Opened) => session.root.all(surface).length > 0;
const onItsWay = within(HtmlLocator.role('progressbar'));
const arrives = (session: Opened) =>
	eventually(session, () => session.root.all(onItsWay).length === 0 || said(session).length > 0);
const saves = (session: Session, name = 'Save') =>
	Effect.andThen(
		session.pressButton(name),
		eventually(session, () => !isOpen(session))
	);
const chosen = (session: Opened, field: Locator.Locator = manual) =>
	textsIn(session, Locator.inside(field, HtmlLocator.role('listitem')));

const replacedBySomebody = ({ client }: Hall, id: string) =>
	Effect.gen(function* () {
		const about = { type: 'application/pdf', size: 100 };
		const { reply } = yield* client.RequestMachineFile({ id, field: 'manual', ...about });
		yield* client.UpdateMachine({
			id,
			revision: 1,
			changes: { manual: { key: reply.key, name: 'theirs.pdf', ...about } }
		});
	});

const made = Effect.gen(function* () {
	const hall = yield* openHall;
	const session = yield* hall.open('/machines/new');
	yield* session.type(input('Name (optional)'), 'Drill');
	yield* session.drop(manual, { files: [pdf('first.pdf')] });
	yield* arrives(session);
	yield* saves(session, 'Create machine');
	const [record] = yield* recordsIn(hall, 1);
	if (!record) throw new Error('No machine was made');
	const kept = Effect.map(hall.client.MachineDetails({ id: record.id }), (found) => found?.record);
	return { hall, record, kept, edit: hall.open(`/machines/${record.id}/edit`) };
});

test('a person makes a record with two files, and the save waits for both', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const release = yield* hall.uploads.hold;
			const session = yield* hall.open('/machines/new');
			yield* session.type(input('Name (optional)'), 'Drill');
			yield* session.drop(manual, { files: [pdf('Rechnung März.pdf')] });
			yield* session.drop(placeFor('Pictures'), { files: [png('front.png')] });
			yield* session.click(within(button('Create machine')));
			yield* session.wait('1 second');
			yield* session.expect(within(Locator.text('Saving will start after them.'))).toExist();
			expect(yield* recordsOf(hall)).toEqual([]);
			yield* release;
			yield* eventually(session, () => !isOpen(session));
			expect(yield* recordsIn(hall, 1)).toMatchObject([
				{
					name: 'Drill',
					manual: { name: 'Rechnung März.pdf', type: 'application/pdf', size: 900 },
					pictures: [{ file: { name: 'front.png' } }]
				}
			]);
		})
	));

test('a failed file keeps the save back until a person tries again or removes it', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			yield* hall.uploads.fail();
			const session = yield* hall.open('/machines/new');
			yield* session.drop(manual, { files: [pdf('saw.pdf')] });
			yield* arrives(session);
			expect(chosen(session)).toEqual([expect.stringContaining('The connection was lost.')]);
			yield* session.pressButton('Create machine');
			expect(said(session)).toContain('Try this file again, or remove it.');
			expect(yield* recordsOf(hall)).toEqual([]);
			yield* hall.uploads.recover;
			yield* session.pressButton('Try again: saw.pdf');
			yield* arrives(session);
			expect(said(session)).toEqual([]);
			yield* saves(session, 'Create machine');
			expect(yield* recordsIn(hall, 1)).toMatchObject([{ manual: { name: 'saw.pdf' } }]);
		})
	));

test('a canceled upload ends its request, and the file from before is back', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* hall.uploads.hold;
			yield* session.drop(manual, { files: [pdf('second.pdf')] });
			yield* eventually(session, () => hall.uploads.sent.includes('second.pdf'));
			expect(chosen(session)).toEqual([expect.stringMatching(/^second\.pdf/)]);
			yield* session.pressButton('Cancel second.pdf');
			expect(hall.uploads.cut).toHaveLength(1);
			expect(chosen(session)).toEqual([expect.stringMatching(/^first\.pdf/)]);
			yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
			expect((yield* kept)?.manual).toEqual(record.manual);
		})
	));

test('a person takes a file out, brings it back, and takes it out for good', () =>
	run(
		Effect.gen(function* () {
			const { kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* session.pressButton('Remove first.pdf');
			expect(chosen(session)).toEqual([expect.stringContaining('Removed on save')]);
			yield* session.pressButton('Undo: first.pdf');
			yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
			yield* session.pressButton('Remove first.pdf');
			expect((yield* kept)?.manual).toEqual(record.manual);
			yield* session.pressButton('Save');
			expect((yield* kept)?.manual).toBeNull();
		})
	));

test('the history says which file came, and which one went', () =>
	run(
		Effect.gen(function* () {
			const { hall, record, edit } = yield* made;
			const session = yield* edit;
			yield* session.drop(manual, { files: [pdf('second.pdf')] });
			yield* arrives(session);
			yield* session.pressButton('Save');
			const page = yield* hall.open(`/machines/${record.id}`);
			expect(
				textsIn(page, Locator.inside(HtmlLocator.role('list'), HtmlLocator.role('listitem')))
			).toContainEqual(expect.stringMatching(/Manual first\.pdf.*second\.pdf/));
		})
	));

test('a part that may have a photo is added without one', () =>
	run(
		Effect.gen(function* () {
			const { kept, edit } = yield* made;
			const session = yield* edit;
			yield* session.pressButton('Add defect');
			yield* session.type(input('Text (optional)'), 'The guard is loose');
			yield* saves(session);
			expect((yield* kept)?.defects).toMatchObject([
				{ text: 'The guard is loose', minutes: null, photo: null }
			]);
		})
	));

test('a copy takes a defect along without its photo, and starts without pictures', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* session.drop(placeFor('Pictures'), { files: [png('front.png')] });
			yield* session.pressButton('Add defect');
			yield* session.type(input('Text (optional)'), 'The guard is loose');
			yield* session.drop(placeFor('Photo (optional)'), { files: [png('guard.png')] });
			yield* arrives(session);
			yield* saves(session);
			yield* saves(yield* hall.open(`/machines/new?copy-of=${record.id}`), 'Create machine');
			const machines = yield* recordsIn(hall, 2);
			expect(yield* kept).toMatchObject({
				pictures: [{ file: { name: 'front.png' } }],
				defects: [{ photo: { name: 'guard.png' } }]
			});
			expect(machines.find(({ id }) => id !== record.id)).toMatchObject({
				pictures: [],
				defects: [{ text: 'The guard is loose', photo: null }]
			});
		})
	));

test('a part that needs a title takes a file of its own', () =>
	run(
		Effect.gen(function* () {
			const { kept, edit } = yield* made;
			const session = yield* edit;
			const picture = placeFor('File (optional)');
			for (const name of ['front', 'back']) {
				yield* session.pressButton('Add drawing');
				yield* session.type(input('Title'), name);
				yield* session.drop(picture, { files: [png(`${name}.png`)] });
				yield* arrives(session);
			}
			yield* saves(session);
			expect((yield* kept)?.drawings).toMatchObject([
				{ title: 'front', file: { name: 'front.png', type: 'image/png' } },
				{ title: 'back', file: { name: 'back.png', type: 'image/png' } }
			]);
		})
	));

test('a command of its own asks for a file on one record, and for none on many', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record } = yield* made;
			const session = yield* hall.open(`/machines/${record.id}`);
			yield* session.click(button('Check'));
			yield* session.answered;
			const protocol = placeFor('Protocol (optional)');
			yield* session.drop(protocol, { files: [pdf('protocol.pdf')] });
			yield* arrives(session);
			yield* saves(session, 'Check');
			expect((yield* kept)?.manual).toMatchObject({ name: 'protocol.pdf' });

			const list = yield* hall.open('/machines');
			yield* list.click(HtmlLocator.role('checkbox', { name: /Drill/ }));
			yield* list.click(button('Actions for 1 selected machine'));
			yield* list.click(HtmlLocator.role('menuitem', { name: /^Check/ }));
			yield* list.answered;
			yield* list.expect(surface).toExist();
			yield* list.expect(protocol).toBeAbsent();
		})
	));

test('a right that ends while the form is open has a sentence at the field', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* hall.takeRole('caretaker');
			yield* session.drop(manual, { files: [pdf('second.pdf')] });
			yield* arrives(session);
			expect(chosen(session)).toEqual([
				expect.stringMatching(/^second\.pdf.*You do not have the right/)
			]);
			expect(hall.uploads.sent).toEqual(['first.pdf']);
			expect((yield* kept)?.manual).toEqual(record.manual);
		})
	));

test('a person who may no longer open the records reads so at the field, and at a file', () =>
	run(
		Effect.gen(function* () {
			const { hall, record, edit } = yield* made;
			const page = yield* hall.open(`/machines/${record.id}`);
			const session = yield* edit;
			yield* hall.takeRole('porter');
			yield* session.drop(manual, { files: [pdf('second.pdf')] });
			yield* arrives(session);
			expect(chosen(session)).toEqual([
				expect.stringContaining('You do not have the right to do this.')
			]);
			expect(hall.uploads.sent).toEqual(['first.pdf']);
			yield* page.click(button('Download first.pdf'));
			const alerts = () => textsIn(page, HtmlLocator.role('alert'));
			yield* eventually(page, () => alerts().length > 0);
			expect(alerts()).toEqual(['You do not have the right to do this.']);
		})
	));

test('a file that somebody replaced meanwhile is named at the field, and the next save replaces it', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* session.drop(manual, { files: [pdf('mine.pdf')] });
			yield* arrives(session);
			yield* replacedBySomebody(hall, record.id);
			yield* session.pressButton('Save');
			expect(said(session)).toEqual([expect.stringMatching(/changed it.* while you typed\.$/)]);
			expect(chosen(session)).toEqual([expect.stringMatching(/^mine\.pdf/)]);
			yield* saves(session);
			expect((yield* kept)?.manual).toMatchObject({ name: 'mine.pdf' });
		})
	));

test('a file that somebody added is named, also when the page heard of it only by its own save', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo({
				...set,
				bookings: set.bookings.slice(0, 8),
				repairs: []
			});
			yield* stubUploads(async () => 200);
			const id = set.parts.find(({ name }) => name === 'Hinge')?.id ?? '';
			const kept = Effect.map(client.PartDetails({ id }), (found) => found?.record);
			const session = yield* visit(url, { url: `/parts/${id}/edit` });
			yield* session.answered;
			yield* session.hold(['PartDetails']);
			const about = { type: 'application/pdf', size: 100 };
			const { reply } = yield* client.RequestPartFile({ id, field: 'dataSheet', ...about });
			yield* client.UpdatePart({
				id,
				revision: (yield* kept)?.revision ?? 0,
				changes: { dataSheet: { key: reply.key, name: 'theirs.pdf', ...about } }
			});
			yield* session.type(input('Name'), 'Strap hinge');
			yield* session.click(within(button('Save and keep editing')));
			yield* passes(session, () => statuses(session).includes('All changes saved'));
			expect(chosen(session, sheet)).toEqual([]);
			yield* session.drop(sheet, { files: [pdf('mine.pdf')] });
			yield* arrives(session);
			yield* session.click(within(button('Save')));
			yield* passes(session, () => said(session).length > 0 || !isOpen(session));
			expect(said(session)).toEqual([expect.stringMatching(/changed it.* while you typed\.$/)]);
			expect(yield* kept).toMatchObject({
				name: 'Strap hinge',
				dataSheet: { name: 'theirs.pdf' }
			});
		})
	));

test('a storage that stays silent for a minute counts as lost', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			yield* hall.uploads.hold;
			const session = yield* hall.open('/machines/new');
			yield* session.drop(manual, { files: [pdf('saw.pdf')] });
			yield* eventually(session, () => chosen(session).some((row) => row.includes('50 %')));
			yield* session.wait('30 seconds');
			expect(said(session)).toEqual([]);
			yield* session.wait('1 minute');
			expect(chosen(session)).toEqual([expect.stringContaining('The connection was lost.')]);
			expect(hall.uploads.cut).toHaveLength(1);
		})
	));

test('a save without an answer goes through the second time, on one record and with the same file', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({
				...set,
				bookings: set.bookings.slice(0, 8),
				repairs: [],
				parts: []
			});
			const uploads = yield* stubUploads(async (request) => {
				const { pathname, search } = new URL(request.url);
				const { method, headers } = request;
				const body = await request.arrayBuffer();
				const answer = await fetch(`${demo.url}${pathname}${search}`, { method, headers, body });
				return answer.status;
			});
			const session = yield* visit(demo.url, { url: '/parts/new' });
			yield* session.answered;
			const sheet = placeFor('Data sheet (optional)');
			const name = input('Name');
			yield* session.type(name, 'Hinge');
			yield* session.drop(sheet, { files: [pdf('Rechnung März.pdf')] });
			yield* arrives(session);
			yield* demo.dropReplyTo('CreatePart');
			yield* session.click(within(button('Create part')));
			yield* session.progressed;
			yield* demo.cut;
			yield* Effect.andThen(session.progressed, session.wait('5 seconds')).pipe(
				Effect.repeat({ times: 4 })
			);
			yield* session.expect(within(Locator.text('No answer from the server'))).toExist();
			yield* session.expect(name).toHaveAttribute('readonly', '');
			expect(chosen(session, sheet)).toEqual([expect.stringMatching(/^Rechnung März\.pdf/)]);
			yield* demo.restore;
			yield* session.click(within(button('Send again')));
			yield* eventually(session, () => !isOpen(session));
			expect(uploads.sent).toEqual(['Rechnung März.pdf']);
			expect(new Set(session.commandIds('CreatePart')).size).toBe(1);
			const { entries } = yield* demo.client.PartPage({
				search: '',
				filters: {},
				sort: { by: 'name', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ name: 'Hinge', dataSheet: { name: 'Rechnung März.pdf', size: 900 } }
			]);
		})
	));

const withPicture = Effect.gen(function* () {
	const machine = yield* made;
	const session = yield* machine.edit;
	yield* session.pressButton('Add drawing');
	yield* session.type(input('Title'), 'front');
	yield* session.drop(placeFor('File (optional)'), { files: [png('front.png')] });
	yield* arrives(session);
	const saved = (count: number) =>
		Effect.andThen(
			saves(session),
			Effect.repeat(machine.kept, {
				until: (found) => Effect.succeed(found?.drawings?.length === count)
			})
		);
	const page = Effect.tap(machine.hall.open(`/machines/${machine.record.id}`), (opened) =>
		eventually(opened, () => opened.root.all(button('Download front.png')).length > 0)
	);
	return { ...machine, session, saved, page };
});

const withTabs = Effect.gen(function* () {
	const tabs: Array<{ address: string; opener: unknown; isClosed: boolean }> = [];
	const storage = { isDown: false };
	const open = () => {
		const tab = { address: '', opener: window as unknown, isClosed: false };
		tabs.push(tab);
		return Object.assign(tab, {
			location: { replace: (address: string) => void (tab.address = address) },
			close: () => void (tab.isClosed = true)
		});
	};
	class Picture {
		src = '';
		readonly complete = true;
		get naturalWidth() {
			return storage.isDown ? 0 : 1;
		}
	}
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			Object.assign(globalThis, {
				Image: Picture,
				window: Object.assign(new EventTarget(), { open })
			})
		),
		() =>
			Effect.sync(() => {
				Reflect.deleteProperty(globalThis, 'window');
				Reflect.deleteProperty(globalThis, 'Image');
			})
	);
	return { tabs, storage };
});

test('a picture opens in a tab of its own', () =>
	run(
		Effect.gen(function* () {
			const { saved, page: opened } = yield* withPicture;
			yield* saved(1);
			const { tabs } = yield* withTabs;
			const page = yield* opened;
			yield* page.click(button('Download front.png'));
			yield* passes(page, () => tabs[0]?.address !== '');
			expect(tabs).toMatchObject([
				{ address: expect.stringContaining('/api/files?'), opener: null, isClosed: false }
			]);
		})
	));

test('the tab of a picture closes when the picture is gone', () =>
	run(
		Effect.gen(function* () {
			const { hall, record, kept, saved, page: opened } = yield* withPicture;
			yield* saved(1);
			const { tabs } = yield* withTabs;
			const page = yield* opened;
			yield* page.answered;
			yield* page.setVisible(false);
			const { revision = 0 } = (yield* kept) ?? {};
			const [picture] = (yield* kept)?.drawings ?? [];
			yield* hall.client.UpdateMachine({
				id: record.id,
				revision,
				changes: {
					drawings: {
						added: [],
						changed: {},
						removed: [picture?.id ?? ''],
						moved: false,
						order: []
					}
				}
			});
			yield* Effect.repeat(kept, {
				until: (machine) => Effect.succeed(machine?.drawings?.length === 0)
			});
			yield* page.click(button('Download front.png'));
			const alerts = () => textsIn(page, HtmlLocator.role('alert'));
			yield* eventually(page, () => alerts().length > 0);
			expect(alerts()).toEqual(['This file is no longer there.']);
			expect(tabs).toMatchObject([{ address: '', isClosed: true }]);
		})
	));

test('a picture that the storage does not give closes its tab and says so', () =>
	run(
		Effect.gen(function* () {
			const { saved, page: opened } = yield* withPicture;
			yield* saved(1);
			const { tabs, storage } = yield* withTabs;
			const page = yield* opened;
			storage.isDown = true;
			yield* page.click(button('Download front.png'));
			const alerts = () => textsIn(page, HtmlLocator.role('alert'));
			yield* passes(page, () => alerts().length > 0);
			expect(alerts()).toEqual(['The file could not be opened. Try again.']);
			expect(tabs).toMatchObject([{ address: '', isClosed: true }]);
		})
	));

test('a picture opens after the sign-in when the session has ended', () =>
	run(
		Effect.gen(function* () {
			const { hall, saved, page: opened } = yield* withPicture;
			yield* saved(1);
			const { tabs } = yield* withTabs;
			const page = yield* opened;
			yield* hall.endSessions;
			yield* page.click(button('Download front.png'));
			yield* eventually(page, () => asked(page).includes('Your session has ended'));
			expect(tabs).toMatchObject([{ address: '', isClosed: true }]);
			yield* page.click(button('Sign in as Arlo Ashdown'));
			yield* passes(page, () => tabs[1]?.address !== undefined && tabs[1].address !== '');
			expect(tabs[1]).toMatchObject({
				address: expect.stringContaining('/api/files?'),
				isClosed: false
			});
			expect(textsIn(page, HtmlLocator.role('alert'))).toEqual([]);
		})
	));

test('two parts with one file stand on the page of their record', () =>
	run(
		Effect.gen(function* () {
			const { session, saved, page: opened } = yield* withPicture;
			yield* session.pressButton('Duplicate drawing 1');
			yield* saved(2);
			const page = yield* opened;
			expect(page.root.all(button('Download front.png'))).toHaveLength(2);
		})
	));

const sheet = placeFor('Data sheet (optional)');
const pictures = placeFor('Pictures');
const PICKERS = {
	'a single field': (session: Opened) =>
		session.click(Locator.inside(sheet, button('Choose file'))),
	'the gallery': (session: Opened) =>
		session.click(Locator.inside(pictures, HtmlLocator.role('button', { name: /pictures$/ }))),
	'a row of the gallery': (session: Opened) =>
		Effect.andThen(
			session.click(within(button('Actions for picture 1'))),
			session.click(HtmlLocator.role('menuitem', { name: 'Replace' }))
		)
};

test.each(['a single field', 'the gallery', 'a row of the gallery'] as const)(
	'a form that saves takes no file from a picker that is still open, in %s',
	(place) =>
		run(
			Effect.gen(function* () {
				const demo = yield* startDemo({
					...set,
					bookings: set.bookings.slice(0, 8),
					repairs: [],
					quotes: []
				});
				const uploads = yield* stubUploads(async () => 200);
				const closer = set.parts.find(({ name }) => name === 'Door closer');
				const session = yield* visit(demo.url, { url: `/parts/${closer?.id}/edit` });
				yield* session.answered;
				yield* session.type(input('Name'), 'Closer');
				yield* PICKERS[place](session);
				const { caught, release } = yield* session.delayNext('UpdatePart');
				yield* session.click(within(button('Save')));
				yield* session.until(caught);
				const files = place === 'a single field' ? [pdf('late.pdf')] : [png('late.png')];
				yield* session.choose(files);
				yield* session.drop(place === 'a single field' ? sheet : pictures, { files });
				expect(textsIn(session, surface).join()).not.toContain('late');
				yield* release;
				yield* eventually(session, () => !isOpen(session));
				expect(uploads.sent).toEqual([]);
				expect(session.inputs('UpdatePart')).toMatchObject([{ changes: { name: 'Closer' } }]);
			})
		)
);

test('an upload goes on after the sign-in, however long that took', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo({
				...set,
				bookings: set.bookings.slice(0, 8),
				repairs: [],
				quotes: []
			});
			const uploads = yield* stubUploads(async () => 200);
			const hinge = set.parts.find(({ name }) => name === 'Hinge')?.id ?? '';
			const session = yield* visit(demo.url, { url: `/parts/${hinge}/edit` });
			yield* session.answered;
			yield* session.type(input('Name'), 'Strap hinge');
			const { caught, release } = yield* session.delayNext('RequestPartFile');
			yield* session.drop(sheet, { files: [pdf('plan.pdf')] });
			yield* caught;
			yield* demo.endSessionsOf('1');
			yield* release;
			yield* eventually(session, () => asked(session).includes('Your session has ended'));
			expect(said(session)).toEqual([]);
			expect(uploads.sent).toEqual([]);
			yield* Effect.acquireRelease(
				Effect.sync(() => vi.useFakeTimers({ now: Date.now() + 3 * 60_000, toFake: ['Date'] })),
				() => Effect.sync(() => vi.useRealTimers())
			);
			yield* session.click(button('Sign in as Arlo Ashdown'));
			yield* passes(session, () => uploads.sent.length > 0 || said(session).length > 0);
			yield* arrives(session);
			expect(said(session)).toEqual([]);
			expect(uploads.sent).toEqual(['plan.pdf']);
			yield* session.expect(input('Name')).toHaveValue('Strap hinge');
			expect(chosen(session, sheet)).toEqual([expect.stringMatching(/^plan\.pdf/)]);
		})
	));

test('"Cancel" goes back to the file that the record has by now', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, record, edit } = yield* made;
			const session = yield* edit;
			yield* hall.uploads.hold;
			yield* session.drop(manual, { files: [pdf('mine.pdf')] });
			yield* eventually(session, () => hall.uploads.sent.includes('mine.pdf'));
			yield* replacedBySomebody(hall, record.id);
			yield* comesBack(session);
			yield* passes(session, () => textsIn(session, surface).join().includes('theirs.pdf'));
			yield* session.pressButton('Cancel mine.pdf');
			expect(chosen(session)).toEqual([expect.stringMatching(/^theirs\.pdf/)]);
			expect(statuses(session)).toContain('No unsaved changes');
			yield* saves(session);
			expect((yield* kept)?.manual?.name).toBe('theirs.pdf');
		})
	));

test('the question before leaving ends a save that waits', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, edit } = yield* made;
			const session = yield* edit;
			const release = yield* hall.uploads.hold;
			yield* session.drop(manual, { files: [pdf('mine.pdf')] });
			yield* eventually(session, () => hall.uploads.sent.includes('mine.pdf'));
			yield* session.click(within(button('Save')));
			yield* session.click(
				within(Locator.and(button('Cancel'), Locator.not(Locator.attr('aria-label'))))
			);
			expect(asked(session)).toContain('Discard what you typed?');
			yield* session.click(button('Keep editing'));
			expect(statuses(session).join()).toContain('Save will wait for it.');
			yield* release;
			yield* arrives(session);
			yield* session.wait('5 seconds');
			expect(isOpen(session)).toBe(true);
			expect((yield* kept)?.manual?.name).toBe('first.pdf');
		})
	));

test('the rest is saved when the right to the file ends while the save waits', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, edit } = yield* made;
			const session = yield* edit;
			yield* hall.uploads.hold;
			yield* session.type(input('Name (optional)'), 'Saw');
			yield* session.drop(manual, { files: [pdf('mine.pdf')] });
			yield* eventually(session, () => hall.uploads.sent.includes('mine.pdf'));
			yield* session.click(within(button('Save')));
			yield* hall.takeRole('caretaker');
			yield* comesBack(session);
			yield* passes(session, () => statuses(session).includes('Everything else is saved'));
			expect(yield* kept).toMatchObject({ name: 'Saw', manual: { name: 'first.pdf' } });
			expect(hall.uploads.cut).toHaveLength(1);
			expect(said(session)).toEqual(['You can no longer change this. It will not be saved.']);
			yield* session.expect(Locator.attr('aria-busy', 'true')).toBeAbsent();
			yield* session.type(input('Name (optional)'), 'Jigsaw');
			yield* saves(session);
			expect(yield* kept).toMatchObject({ name: 'Jigsaw', manual: { name: 'first.pdf' } });
		})
	));

test('a person who types while the save waits reads that they have to save again', () =>
	run(
		Effect.gen(function* () {
			const { hall, kept, edit } = yield* made;
			const session = yield* edit;
			const release = yield* hall.uploads.hold;
			const again = 'You changed the form, so press Save again.';
			yield* session.drop(manual, { files: [pdf('mine.pdf')] });
			yield* eventually(session, () => hall.uploads.sent.includes('mine.pdf'));
			yield* session.click(within(button('Save')));
			yield* session.type(input('Name (optional)'), 'Saw');
			expect(statuses(session).join()).toContain(again);
			yield* session.click(within(button('Save')));
			expect(statuses(session).join()).toContain('Saving will start after it.');
			yield* session.type(input('Name (optional)'), 'Jigsaw');
			yield* release;
			yield* arrives(session);
			yield* session.wait('5 seconds');
			expect((yield* kept)?.manual?.name).toBe('first.pdf');
			yield* hall.uploads.hold;
			yield* session.drop(manual, { files: [pdf('later.pdf')] });
			expect(statuses(session).join()).toContain('Save will wait for it.');
		})
	));

test('a refused file is gone in the next form', () =>
	run(
		Effect.gen(function* () {
			const hall = yield* openHall;
			const session = yield* hall.open('/machines/new');
			yield* session.click(within(HtmlLocator.role('checkbox', { name: 'Create another' })));
			yield* session.type(input('Name (optional)'), 'Drill');
			yield* session.drop(manual, { files: [png('private.png')] });
			expect(chosen(session)).toEqual([expect.stringContaining('private.png')]);
			yield* session.pressButton('Create machine');
			yield* session.wait('1 second');
			expect(yield* recordsIn(hall, 1)).toHaveLength(1);
			expect(chosen(session)).toEqual([]);
		})
	));
