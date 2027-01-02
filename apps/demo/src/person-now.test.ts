import { setTimeout as pause } from 'node:timers/promises';
import { format } from 'node:util';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Router } from 'effect/ui';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { Sessions } from '#repo/ui';
import { CurrentPerson, SessionEnded, tokenOf } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { generateFixtures } from './fixtures.ts';
import { AppRoute } from './pages.ts';
import { button, searchField, storageOver, surface, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const ADA = '4';
const OTHER = '9';
const nameOf = (id: string) => personWith(id).name;
const signIn = HtmlLocator.role('alertdialog');
const newBooking = button('New booking');
const reason = HtmlLocator.label('Reason (optional)');
const accountMenu = Locator.inside(
	Locator.attr('id', 'sidebar'),
	Locator.attr('aria-haspopup', 'menu')
);
const whoStands = (session: Session) =>
	session.root.all(Locator.attr('id', 'sidebar')).map(Locator.textOf).join(' ');
const comeBack = Effect.fn(function* (session: Session) {
	yield* session.setVisible(false);
	yield* session.setVisible(true);
	yield* session.answered;
});
const keptIn = (signedIn: ReadonlyMap<string, string>) =>
	JSON.parse(signedIn.get('session') ?? 'null') as {
		readonly person: { readonly id: string; readonly name: string; readonly role: string };
		readonly token: string;
	};
const inPulse = (change: (body: string) => string) => (body: string, tag: string) =>
	tag === 'PilasterPulse' ? change(body) : body;

test('a reload and a second tab show the name and the role of the server, also without a connection', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, cut } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			yield* changePerson(ADA, { name: 'Ada Moor', role: 'reception' });
			const first = yield* visit(url, { signedIn, person: ADA });
			yield* first.answered;
			expect(whoStands(first)).toContain('Ada MoorReception');
			yield* cut;
			const second = yield* visit(url, { signedIn });
			yield* second.settled;
			expect(whoStands(second)).toContain('Ada MoorReception');
			yield* second.expect(signIn).toBeAbsent();
		})
	));

test('a role given while the page is open adds its rows and buttons within 30 seconds, without a restart of the page', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, makeMember } = yield* startDemo(few);
			yield* makeMember(ADA);
			const session = yield* visit(url, { person: ADA });
			yield* session.answered;
			yield* session.expect(newBooking).toBeAbsent();
			const own = few.bookings.filter(({ personId }) => personId === ADA);
			expect(session.codes()).toHaveLength(own.length);
			yield* session.click(accountMenu);
			yield* changePerson(ADA, { role: 'office' });
			yield* session.wait('30 seconds');
			yield* session.answered;
			yield* session.expect(newBooking).toExist();
			expect(session.codes()).toHaveLength(few.bookings.length);
			yield* session.expect(HtmlLocator.role('menuitem', { name: 'Sign out' })).toExist();
			yield* session.expect(signIn).toBeAbsent();
		})
	));

test.each([
	{ url: '/rooms', says: 'You do not have the right to see rooms.' },
	{ url: `/rooms/${few.rooms[0]?.id}`, says: 'You do not have the right to see this room.' }
])('a role taken away is told at $url, and its return opens the page again', ({ url: at, says }) =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: at });
			yield* session.answered;
			const room = Locator.text(few.rooms[0]?.name ?? '', { exact: false });
			expect(session.root.all(room).length).toBeGreaterThan(0);
			yield* makeMember(ADA);
			yield* comeBack(session);
			yield* session.expect(Locator.text(says)).toExist();
			yield* session.expect(room).toBeAbsent();
			expect(session.history.current().url).toBe(at);
			yield* changePerson(ADA, { role: 'office' });
			yield* comeBack(session);
			expect(session.root.all(room).length).toBeGreaterThan(0);
		})
	)
);

test('an import whose right is gone closes, and opens again with the right', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: '/parts/import' });
			yield* session.answered;
			const closed = Locator.text('This page does not exist.', { exact: false });
			yield* session.expect(closed).toBeAbsent();
			yield* makeMember(ADA);
			yield* comeBack(session);
			yield* session.expect(closed).toExist();
			yield* changePerson(ADA, { role: 'office' });
			yield* comeBack(session);
			yield* session.expect(closed).toBeAbsent();
			expect(session.history.current().url).toBe('/parts/import');
		})
	));

test.each([
	{ by: 'two releases by turns', nameOf: (answer: number) => (answer % 2 ? 'Ada' : 'Ada Moor') },
	{ by: 'a value that is new in each answer', nameOf: (answer: number) => `Ada ${answer}` }
])('a page at rest asks once in 30 seconds, also with $by', ({ nameOf }) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			let answers = 0;
			const session = yield* visit(url, {
				person: ADA,
				changed: {
					answered: inPulse((body) =>
						body.replace(/("person":\{"id":"4","name":)"[^"]*"/, `$1"${nameOf((answers += 1))}"`)
					)
				}
			});
			const atRest = session.until(Effect.promise(() => pause(300)));
			yield* session.release;
			yield* atRest;
			for (let round = 0; round < 3; round += 1) {
				answers = round;
				session.inputs('PilasterPulse');
				yield* session.wait('30 seconds');
				yield* atRest;
				expect(session.inputs('PilasterPulse')).toHaveLength(1);
				expect(whoStands(session)).toContain(nameOf(round + 1));
			}
		})
	)
);

test('a command refused for a right brings the new role at once', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: '/rooms/new' });
			yield* session.answered;
			yield* session.type(HtmlLocator.label('Name'), 'Attic');
			yield* session.type(HtmlLocator.label('Capacity'), '2');
			expect(whoStands(session)).toContain('Office');
			yield* makeMember(ADA);
			yield* session.click(button('Create room'));
			yield* session.answered;
			expect(whoStands(session)).toContain('Member');
			yield* session.expect(HtmlLocator.label('Name')).toHaveValue('Attic');
		})
	));

test('a server that names somebody else closes the page and leaves nothing of the person before', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const { url } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			let isOther = false;
			const other = JSON.stringify(personWith(OTHER));
			const session = yield* visit(url, {
				signedIn,
				store,
				person: ADA,
				changed: {
					answered: inPulse((body) =>
						isOther ? body.replace(/"person":\{"id":"4"[^}]*\}/, `"person":${other}`) : body
					)
				}
			});
			yield* session.answered;
			yield* session.wait('1 second');
			yield* session.follow(`/bookings/${few.bookings[0]?.id}/edit`);
			yield* session.answered;
			yield* session.type(reason, 'Pitch rehearsal');
			const own = (keys: readonly string[]) => keys.filter((key) => key.startsWith('signed-in/4/'));
			expect(own(yield* store.keys)).not.toEqual([]);
			isOther = true;
			yield* comeBack(session);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Pitch rehearsal', { exact: false })).toBeAbsent();
			expect(session.history.current().url).not.toContain('bookings');
			expect(own(yield* store.keys)).toEqual([]);
			expect(keptIn(signedIn).person).toEqual(personWith(OTHER));
			expect(whoStands(session)).toContain(nameOf(OTHER));
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('an answer that comes after a sign-in of somebody else changes nothing', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const session = yield* visit(url, { signedIn, person: ADA });
			yield* session.answered;
			yield* changePerson(ADA, { name: 'Ada Moor' });
			const late = yield* session.delayNext('PilasterPulse');
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.until(late.caught);
			yield* session.follow('/sign-out');
			const picker = Locator.inside(signIn, HtmlLocator.role('combobox', { name: 'Person' }));
			yield* session.click(picker);
			yield* session.click(HtmlLocator.role('option', { name: nameOf(OTHER) }));
			yield* session.click(button(`Sign in as ${nameOf(OTHER)}`));
			yield* late.release;
			yield* session.answered;
			expect(keptIn(signedIn).person.id).toBe(OTHER);
			expect(whoStands(session)).toContain(nameOf(OTHER));
			expect(whoStands(session)).not.toContain('Ada Moor');
		})
	));

test('a tab follows the role that another tab read, and its own older answer changes nothing', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, makeMember } = yield* startDemo(few);
			const written: string[] = [];
			const signedIn = new (class extends Map<string, string> {
				override set(key: string, value: string) {
					written.push(value);
					return super.set(key, value);
				}
			})();
			const first = yield* visit(url, { signedIn, person: ADA });
			yield* first.answered;
			yield* first.type(searchField, 'Pitch');
			const second = yield* visit(url, { signedIn });
			yield* second.answered;
			yield* makeMember(ADA);
			const late = yield* first.delayNext('PilasterPulse');
			yield* first.setVisible(false);
			yield* first.setVisible(true);
			yield* first.until(late.caught);
			yield* changePerson(ADA, { name: 'Ada Moor', role: 'reception' });
			yield* comeBack(second);
			expect(keptIn(signedIn).person).toMatchObject({ name: 'Ada Moor', role: 'reception' });
			written.length = 0;
			yield* late.release;
			yield* first.answered;
			expect(keptIn(signedIn).person).toMatchObject({ name: 'Ada Moor', role: 'reception' });
			expect(written.filter((value) => value.includes('member'))).toEqual([]);
			expect(whoStands(first)).toContain('Ada MoorReception');
			yield* first.expect(searchField).toHaveValue('Pitch');
		})
	));

test('a role that a person writes into the browser opens nothing that the server refuses', () =>
	run(
		Effect.gen(function* () {
			const { url, makeMember } = yield* startDemo(few);
			yield* makeMember(ADA);
			const forged = { ...personWith(ADA), role: 'office' };
			const signedIn = new Map([
				['session', JSON.stringify({ person: forged, token: tokenOf(ADA, 'forged') })]
			]);
			const session = yield* visit(url, {
				signedIn,
				url: '/rooms',
				changed: { answered: inPulse((body) => body.replace(/,"person":\{"id":"4"[^}]*\}/, '')) }
			});
			yield* session.answered;
			expect(whoStands(session)).toContain('Office');
			yield* session.expect(Locator.text('You do not have the right to see rooms.')).toExist();
			yield* session.expect(Locator.text(few.rooms[0]?.name ?? '', { exact: false })).toBeAbsent();
			yield* session.follow('/bookings');
			yield* session.answered;
			expect(session.codes()).toEqual(
				few.bookings.filter(({ personId }) => personId === ADA).map(({ id }) => id)
			);
			yield* session.expect(newBooking).toBeAbsent();
		})
	));

test('an open edit form keeps what was typed while the role is away, and saves it once the role is back', () =>
	run(
		Effect.gen(function* () {
			const { url, client, changePerson, makeMember } = yield* startDemo(few);
			const id = few.rooms[0]?.id ?? '';
			const session = yield* visit(url, { person: ADA, url: `/rooms/${id}/edit` });
			yield* session.answered;
			const name = HtmlLocator.label('Name');
			yield* session.type(name, 'Attic');
			yield* makeMember(ADA);
			yield* comeBack(session);
			expect(whoStands(session)).toContain('Member');
			yield* session.expect(name).toHaveValue('Attic');
			yield* changePerson(ADA, { role: 'office' });
			yield* comeBack(session);
			yield* session.expect(name).toHaveValue('Attic');
			yield* session.click(button('Save'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			expect(yield* client.RoomDetails({ id })).toMatchObject({
				record: { name: 'Attic' }
			});
		})
	));

const { id: requested = '', roomId = '' } =
	few.bookings.find(({ status }) => status === 'requested') ?? {};

test.each([
	{
		what: 'a new room',
		at: '/rooms/new',
		typed: ['Name', 'Capacity'],
		submit: 'Create room'
	},
	{
		what: 'a changed room',
		at: `/rooms/${few.rooms[0]?.id}/edit`,
		typed: ['Name'],
		submit: 'Save'
	},
	{
		what: 'the reason of an action',
		at: `/bookings/${requested}`,
		opens: 'Decline',
		typed: ['Reason'],
		submit: 'Decline booking'
	}
])('$what that was refused without the role is saved once the role is back', (form) =>
	run(
		Effect.gen(function* () {
			const { url, changePerson, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: form.at });
			yield* session.answered;
			if (form.opens) yield* session.click(button(form.opens));
			const inputs = form.typed.map((label) => HtmlLocator.label(label));
			for (const input of inputs) yield* session.type(input, '12');
			yield* makeMember(ADA);
			const submit = Locator.inside(surface, button(form.submit));
			yield* session.click(submit);
			yield* session.answered;
			const refusals = () =>
				session.root
					.all(HtmlLocator.role('alert'))
					.map(Locator.textOf)
					.filter((text) => text.includes('You do not have the right to do this.'));
			yield* changePerson(ADA, { name: 'Ada Moor' });
			yield* comeBack(session);
			expect(whoStands(session)).toContain('Ada MoorMember');
			expect(refusals()).toHaveLength(1);
			yield* session.expect(submit).toBeAbsent();
			yield* changePerson(ADA, { role: 'office' });
			yield* comeBack(session);
			expect(refusals()).toEqual([]);
			for (const input of inputs) yield* session.expect(input).toHaveValue('12');
			yield* session.click(submit);
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(signIn).toBeAbsent();
		})
	)
);

test('a refusal stays when the record changes and the person does not', () =>
	run(
		Effect.gen(function* () {
			const bookings = few.bookings.map((booking) =>
				booking.id === requested ? { ...booking, personId: ADA } : booking
			);
			const { url, client, makeMember } = yield* startDemo({ ...few, bookings });
			const session = yield* visit(url, {
				person: ADA,
				url: `/bookings/${requested}`,
				changed: {
					answered: inPulse((body) =>
						body.replace(/("person":\{"id":"4"[^}]*"role":)"member"/, '$1"office"')
					)
				}
			});
			yield* session.answered;
			yield* session.click(button('Decline'));
			yield* session.type(HtmlLocator.label('Reason'), '12');
			yield* makeMember(ADA);
			yield* session.click(Locator.inside(surface, button('Decline booking')));
			yield* session.answered;
			const refusal = Locator.inside(surface, HtmlLocator.role('alert'));
			yield* session.expect(refusal).toHaveText(/You do not have the right to do this\./);
			const changes = { reason: 'Choir' };
			yield* client.ChangeBooking({ bookingId: requested, roomId, revision: 1, changes });
			yield* comeBack(session);
			yield* session.expect(Locator.text('Choir')).toExist();
			yield* session.expect(refusal).toHaveText(/You do not have the right to do this\./);
		})
	));

test('the refusal of an action without a form stays until the person closes it', () =>
	run(
		Effect.gen(function* () {
			const part = few.parts.find(({ internal, price }) => internal && price !== null);
			const { url, changePerson, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA, url: `/parts/${part?.id}` });
			yield* session.answered;
			yield* makeMember(ADA);
			yield* session.click(button('Show to everybody'));
			yield* session.answered;
			const refusal = Locator.inside(surface, HtmlLocator.role('alert'));
			yield* session.expect(refusal).toHaveText(/You do not have the right to do this\./);
			yield* changePerson(ADA, { role: 'office' });
			yield* comeBack(session);
			yield* session.expect(refusal).toHaveText(/You do not have the right to do this\./);
		})
	));

test('a column that the schema does not name reaches neither the answer nor the browser', () =>
	run(
		Effect.gen(function* () {
			const { url, traffic, changePerson } = yield* startDemo(few);
			const signedIn = new Map<string, string>();
			const row = { name: 'Ada Moor', note: 'Late with the rent' };
			yield* changePerson(ADA, row);
			const session = yield* visit(url, { signedIn, person: ADA });
			yield* session.answered;
			expect(whoStands(session)).toContain('Ada Moor');
			const answers = traffic.filter(({ asked }) => asked.includes('PilasterPulse'));
			expect(answers.some(({ answered }) => answered.includes('Ada Moor'))).toBe(true);
			expect(answers.filter(({ answered }) => answered.includes('rent'))).toEqual([]);
			expect([...signedIn.values()].join()).not.toContain('rent');
		})
	));

test('a new role leaves everything that the browser keeps of the person', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const { url, makeMember } = yield* startDemo(few);
			const session = yield* visit(url, { store, person: ADA });
			yield* session.answered;
			yield* session.follow('/rooms');
			yield* session.answered;
			yield* session.wait('1 second');
			const before = yield* store.keys;
			expect(before.length).toBeGreaterThan(1);
			yield* makeMember(ADA);
			yield* comeBack(session);
			expect(whoStands(session)).toContain('Member');
			expect(yield* store.keys).toEqual(expect.arrayContaining([...before]));
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a person who does not fit the class leaves the rest of the pulse, and no value of theirs is in the log', () => {
	const lines: string[] = [];
	const spies = (['log', 'error'] as const).map((level) =>
		vi.spyOn(console, level).mockImplementation((...told) => void lines.push(format(...told)))
	);
	return run(
		Effect.gen(function* () {
			const { url, traffic, changePerson } = yield* startDemo(few);
			const session = yield* visit(url, { person: ADA });
			yield* session.answered;
			yield* changePerson(ADA, { name: 'Ada Moor', teamIds: 'Quagga' as never });
			traffic.length = 0;
			yield* comeBack(session);
			const pulses = traffic.filter(({ asked }) => asked.includes('PilasterPulse'));
			expect(pulses.length).toBeGreaterThan(0);
			for (const { answered } of pulses) {
				expect(JSON.parse(answered)).toMatchObject({
					exit: { _tag: 'Success', value: { runs: [], notices: { unread: 0 } } }
				});
				expect(answered).not.toContain('Ada');
			}
			expect(whoStands(session)).toContain(`${nameOf(ADA)}Office`);
			expect(lines.join('\n')).toContain('teamIds');
			expect(lines.join('\n')).toContain(`person: '${ADA}'`);
			expect(lines.join('\n')).not.toContain('Quagga');
		})
	).finally(() => spies.forEach((spy) => spy.mockRestore()));
});

const Ada = { id: Schema.String, name: Schema.String };
const ada = { id: 'ada', name: 'Ada' };

const startedWith = (person: Schema.Codec<typeof ada, { readonly id: string }>) =>
	Effect.map(
		Layer.build(
			Sessions.layer({
				person: { schema: person },
				ended: SessionEnded,
				home: '/overview',
				title: 'Acme admin'
			}).pipe(
				Layer.provide(
					Router.memory({ routes: AppRoute, history: Router.memoryHistory('/bookings') })
				)
			)
		),
		Context.get(Sessions)
	);
const isSignedIn = ({ state }: typeof Sessions.Service) =>
	Effect.map(SubscriptionRef.get(state), ({ session }) => session !== null);

test('a new optional field keeps the session, and a new required one asks for one sign-in', () =>
	run(
		Effect.gen(function* () {
			const before = yield* startedWith(Schema.Struct(Ada));
			yield* before.signIn({ person: ada, token: 'first' });
			const role = Schema.Literals(['office', 'member']);
			const optional = Schema.Struct({ ...Ada, role: Schema.optionalKey(role) });
			expect(yield* isSignedIn(yield* startedWith(optional))).toBe(true);
			const required = Schema.Struct({ ...Ada, role });
			const after = yield* startedWith(required);
			expect(yield* isSignedIn(after)).toBe(false);
			const asOffice = { ...ada, role: 'office' };
			yield* after.signIn({ person: asOffice, token: 'second' });
			expect(yield* isSignedIn(yield* startedWith(required))).toBe(true);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('the class of the signed-in person names what the browser keeps', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const sessions = yield* startedWith(CurrentPerson.schema as never);
			const row = { ...personWith(ADA), note: 'Late with the rent' };
			yield* sessions.signIn({ person: row, token: 'first' });
			expect(JSON.parse((yield* store.get('session')) ?? '')).toEqual({
				person: personWith(ADA),
				token: 'first'
			});
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

const knownTo = ({ state }: typeof Sessions.Service) =>
	Effect.flatMap(SubscriptionRef.get(state), ({ session }) =>
		Effect.fromNullishOr(session).pipe(Effect.orDie)
	);

test('a tab of the release before leaves the open form of a newer tab, and the two stop writing', () =>
	run(
		Effect.gen(function* () {
			const { url, changePerson } = yield* startDemo(few);
			const written: string[] = [];
			const signedIn = new (class extends Map<string, string> {
				override set(key: string, value: string) {
					written.push(value);
					return super.set(key, value);
				}
			})();
			const session = yield* visit(url, {
				signedIn,
				person: ADA,
				url: `/bookings/${few.bookings[0]?.id}/edit`
			});
			yield* session.answered;
			yield* session.type(reason, 'Pitch rehearsal');
			const old = yield* startedWith(Schema.Struct(Ada)).pipe(
				Effect.provide(KeyValueStore.layerStorage(() => storageOver(signedIn)))
			);
			const row = { ...personWith(ADA), name: 'Ada Moor' };
			yield* changePerson(ADA, { name: 'Ada Moor' });
			yield* old.learn(yield* knownTo(old), row);
			expect(keptIn(signedIn).person).toEqual(row);
			yield* session.hold(['PilasterPulse']);
			yield* session.setVisible(false);
			yield* session.setVisible(true);
			yield* session.settled;
			expect(whoStands(session)).toContain('Ada MoorOffice');
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			yield* session.expect(signIn).toBeAbsent();
			yield* session.answered;
			expect(whoStands(session)).toContain('Ada MoorOffice');
			yield* session.expect(reason).toHaveValue('Pitch rehearsal');
			expect(keptIn(signedIn).person).toEqual(row);
			written.length = 0;
			for (let round = 0; round < 3; round += 1) {
				yield* old.followStore;
				yield* old.learn(yield* knownTo(old), row);
				yield* comeBack(session);
			}
			expect(written).toEqual([]);
			expect((yield* knownTo(old)).person).toBe(JSON.stringify({ id: ADA, name: 'Ada Moor' }));
		})
	));

test.each([
	{ what: 'another person', person: { id: 'bo', name: 'Bo' }, token: 'first' },
	{ what: 'another session', person: ada, token: 'second' }
])('a tab closes when the release before keeps $what', ({ person, token }) =>
	run(
		Effect.gen(function* () {
			const newer = yield* startedWith(Schema.Struct({ ...Ada, role: Schema.String }));
			const asOffice = { ...ada, role: 'office' };
			yield* newer.signIn({ person: asOffice, token: 'first' });
			const old = yield* startedWith(Schema.Struct(Ada));
			yield* old.signIn({ person, token });
			yield* newer.followStore;
			expect(yield* isSignedIn(newer)).toBe(false);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	)
);

const personIn = Effect.gen(function* () {
	const store = yield* KeyValueStore.KeyValueStore;
	const kept = JSON.parse((yield* store.get('session')) ?? 'null') as { readonly person: unknown };
	return kept.person;
});
const asOffice = { ...ada, role: 'office' };

test('a newer tab keeps its session when the stored person does not fit its class, and writes the person again', () =>
	run(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const withRole = Schema.Struct({ ...Ada, role: Schema.String });
			const newer = yield* startedWith(withRole);
			yield* newer.signIn({ person: asOffice, token: 'first' });
			yield* store.set('session', JSON.stringify({ person: ada, token: 'first' }));
			yield* newer.followStore;
			yield* newer.learn(yield* knownTo(newer), asOffice);
			expect(yield* isSignedIn(newer)).toBe(true);
			expect(yield* isSignedIn(yield* startedWith(withRole))).toBe(true);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

const withOptionalRole = Schema.Struct({ ...Ada, role: Schema.optionalKey(Schema.String) });

test('a tab of the release before keeps the field that it does not know', () =>
	run(
		Effect.gen(function* () {
			const newer = yield* startedWith(withOptionalRole);
			yield* newer.signIn({ person: asOffice, token: 'first' });
			const old = yield* startedWith(Schema.Struct(Ada));
			yield* old.learn(yield* knownTo(old), { ...ada, name: 'Ada Moor' });
			yield* newer.followStore;
			const { person } = yield* knownTo(newer);
			expect(JSON.parse(person)).toEqual({ ...asOffice, name: 'Ada Moor' });
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a field that the server takes away is gone in the store when the class knows it', () =>
	run(
		Effect.gen(function* () {
			const sessions = yield* startedWith(withOptionalRole);
			yield* sessions.signIn({ person: asOffice, token: 'first' });
			yield* sessions.learn(yield* knownTo(sessions), ada);
			expect(yield* personIn).toEqual(ada);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test.each([
	{ what: 'person', person: { id: 'bo', name: 'Bo' }, token: 'first' },
	{ what: 'session', person: ada, token: 'second' }
])('a tab of the release before gives no field to another $what', ({ person, token }) =>
	run(
		Effect.gen(function* () {
			const newer = yield* startedWith(withOptionalRole);
			yield* newer.signIn({ person: asOffice, token: 'first' });
			const old = yield* startedWith(Schema.Struct(Ada));
			yield* old.signIn({ person, token });
			expect(yield* personIn).toEqual(person);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	)
);
