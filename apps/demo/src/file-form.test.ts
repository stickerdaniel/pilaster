import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { alert, input, within } from './testing/forms.ts';
import { openHall } from './testing/machines.ts';
import { startDemo } from './testing/server.ts';
import { placeFor, pdf, png, stubUploads } from './testing/uploads.ts';

type Hall = Effect.Success<typeof openHall>;
type Session = Effect.Success<ReturnType<Hall['open']>>;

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
const textsIn = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const said = (session: Session) => textsIn(session, alert);
const eventually = (session: Session, isTrue: () => boolean) =>
	session.until(
		Effect.asVoid(
			Effect.repeat(
				Effect.promise(() => pause(2)),
				{ until: () => isTrue() }
			)
		)
	);
const isOpen = (session: Session) => session.root.all(surface).length > 0;
const onItsWay = within(HtmlLocator.role('progressbar'));
const arrives = (session: Session) =>
	eventually(session, () => session.root.all(onItsWay).length === 0 || said(session).length > 0);
const saves = (session: Session, name = 'Save') =>
	Effect.andThen(
		session.press(name),
		eventually(session, () => !isOpen(session))
	);
const chosen = (session: Session, field: Locator.Locator = manual) =>
	textsIn(session, Locator.inside(field, HtmlLocator.role('listitem')));

const made = Effect.gen(function* () {
	const hall = yield* openHall;
	const session = yield* hall.open('/machines/new');
	yield* session.type(input('Name (optional)'), 'Drill');
	yield* session.drop(manual, { files: [pdf('first.pdf')] });
	yield* arrives(session);
	yield* saves(session, 'Create machine');
	const [record] = yield* recordsOf(hall);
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
			yield* session.press('Add picture');
			yield* session.drop(placeFor('File (optional)'), { files: [png('front.png')] });
			yield* session.click(within(button('Create machine')));
			yield* session.wait('1 second');
			yield* session.expect(within(Locator.text('Saving starts after them.'))).toExist();
			expect(yield* recordsOf(hall)).toEqual([]);
			yield* release;
			yield* eventually(session, () => !isOpen(session));
			expect(yield* recordsOf(hall)).toMatchObject([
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
			yield* session.press('Create machine');
			expect(said(session)).toContain('Try this file again, or remove it.');
			expect(yield* recordsOf(hall)).toEqual([]);
			yield* hall.uploads.recover;
			yield* session.press('Try again: saw.pdf');
			yield* arrives(session);
			expect(said(session)).toEqual([]);
			yield* saves(session, 'Create machine');
			expect(yield* recordsOf(hall)).toMatchObject([{ manual: { name: 'saw.pdf' } }]);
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
			yield* session.press('Cancel second.pdf');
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
			yield* session.press('Remove first.pdf');
			expect(chosen(session)).toEqual([expect.stringContaining('Removed on save')]);
			yield* session.press('Undo: first.pdf');
			yield* session.expect(within(Locator.text('No unsaved changes'))).toExist();
			yield* session.press('Remove first.pdf');
			expect((yield* kept)?.manual).toEqual(record.manual);
			yield* session.press('Save');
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
			yield* session.press('Save');
			const page = yield* hall.open(`/machines/${record.id}`);
			expect(
				textsIn(page, Locator.inside(HtmlLocator.role('list'), HtmlLocator.role('listitem')))
			).toContainEqual(expect.stringMatching(/Manual first\.pdf.*second\.pdf/));
		})
	));

test('each part takes a picture of its own', () =>
	run(
		Effect.gen(function* () {
			const { kept, edit } = yield* made;
			const session = yield* edit;
			const picture = placeFor('File (optional)');
			for (const name of ['front', 'back']) {
				yield* session.press('Add picture');
				yield* session.type(input('About (optional)'), name);
				yield* session.drop(picture, { files: [png(`${name}.png`)] });
				yield* arrives(session);
			}
			yield* saves(session);
			expect((yield* kept)?.pictures).toMatchObject([
				{ about: 'front', file: { name: 'front.png', type: 'image/png' } },
				{ about: 'back', file: { name: 'back.png', type: 'image/png' } }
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
			const about = { type: 'application/pdf', size: 100 };
			const { reply } = yield* hall.client.RequestMachineFile({
				id: record.id,
				field: 'manual',
				...about
			});
			yield* hall.client.UpdateMachine({
				id: record.id,
				revision: 1,
				changes: { manual: { key: reply.key, name: 'theirs.pdf', ...about } }
			});
			yield* session.press('Save');
			expect(said(session)).toEqual([
				expect.stringMatching(/changed it.*Save again to replace it with yours\.$/)
			]);
			expect(chosen(session)).toEqual([expect.stringMatching(/^mine\.pdf/)]);
			yield* saves(session);
			expect((yield* kept)?.manual).toMatchObject({ name: 'mine.pdf' });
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

const withTabs = Effect.gen(function* () {
	const tabs: Array<{ address: string; opener: unknown; isClosed: boolean }> = [];
	const open = () => {
		const tab = { address: '', opener: window as unknown, isClosed: false };
		tabs.push(tab);
		return Object.assign(tab, {
			location: { replace: (address: string) => void (tab.address = address) },
			close: () => void (tab.isClosed = true)
		});
	};
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			Object.assign(globalThis, { window: Object.assign(new EventTarget(), { open }) })
		),
		() => Effect.sync(() => Reflect.deleteProperty(globalThis, 'window'))
	);
	return tabs;
});

test('a picture opens in a tab of its own, and the tab closes when the picture is gone', () =>
	run(
		Effect.gen(function* () {
			const { hall, record, kept, edit } = yield* made;
			const session = yield* edit;
			yield* session.press('Add picture');
			yield* session.type(input('About (optional)'), 'front');
			yield* session.drop(placeFor('File (optional)'), { files: [png('front.png')] });
			yield* arrives(session);
			yield* saves(session);
			const tabs = yield* withTabs;
			const page = yield* hall.open(`/machines/${record.id}`);
			const open = button('Download front.png');
			yield* page.click(open);
			yield* eventually(page, () => tabs[0]?.address !== '');
			expect(tabs).toMatchObject([
				{ address: expect.stringContaining('/api/files?'), opener: null, isClosed: false }
			]);
			const { revision = 0 } = (yield* kept) ?? {};
			const [picture] = (yield* kept)?.pictures ?? [];
			yield* page.answered;
			yield* page.hold(['MachineDetails']);
			yield* hall.client.UpdateMachine({
				id: record.id,
				revision,
				changes: {
					pictures: {
						added: [],
						changed: {},
						removed: [picture?.id ?? ''],
						moved: false,
						order: []
					}
				}
			});
			yield* Effect.repeat(kept, {
				until: (machine) => Effect.succeed(machine?.pictures?.length === 0)
			});
			yield* page.click(open);
			const alerts = () => textsIn(page, HtmlLocator.role('alert'));
			yield* eventually(page, () => alerts().length > 0);
			expect(alerts()).toEqual(['This file is no longer there.']);
			expect(tabs[1]?.isClosed).toBe(true);
		})
	));
