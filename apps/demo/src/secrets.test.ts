import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { plainSecret } from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { bindFields } from '#repo/fields/internal';
import { entryOf, kitOf } from '#repo/ui/internal';
import { takesOf } from '../../../packages/ui/src/import/takes.ts';
import { holds } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, surface } from './testing/app.ts';
import { alert, input, picker, within } from './testing/forms.ts';
import { CODE, FIRST, Mailboxes, openPost, PostAdmin, RECEPTION } from './testing/mailboxes.ts';
import { linesSaved, savedFiles } from './testing/saved.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof openPost>>['open']>>;
const textsOf = ({ root }: Session, at: Locator.Locator) => root.all(at).map(Locator.textOf);
const facts = (session: Session) => textsOf(session, HtmlLocator.role('definition'));
const history = (session: Session) =>
	textsOf(session, HtmlLocator.role('region', { name: /^History/ })).join(' ');
const remove = within(HtmlLocator.role('button', { name: 'Remove the recovery code' }));
const NEW = ' a second word ';
const LOCKED = 'The server lacks its key, so nobody can open this.';
const CLOSED = 'The server lacks its key, so nobody can change this. The other fields will save.';
const saved = savedFiles();

const LASTS = 'Its former value cannot come back.';

test('a changed or removed secret has no Undo, and its value stays', () =>
	run(
		Effect.gen(function* () {
			const { open, read, records } = yield* openPost();
			const undo = button('Undo');
			const saves = Effect.fn(function* (
				change: (session: Session) => ReturnType<Session['press']>
			) {
				const session = yield* open('/mailboxes/info/edit');
				yield* change(session);
				yield* session.submit('Save');
				yield* session.expect(undo).toBeAbsent();
				expect(session.root.text()).toContain(LASTS);
			});
			yield* saves((session) => session.type(input('Password'), NEW));
			expect(yield* read('password')).toBe(NEW);
			yield* saves((session) => session.press(remove));
			expect(yield* read('recovery')).toBeNull();
			yield* saves((session) =>
				Effect.andThen(
					session.type(input('Name (optional)'), 'Post'),
					session.type(input('Password'), FIRST)
				)
			);
			expect(yield* read('password')).toBe(FIRST);
			expect((yield* records).map(({ name }) => name)).toEqual(['Post']);

			const session = yield* open('/mailboxes/info/edit');
			yield* session.type(input('Name (optional)'), 'Info');
			yield* session.submit('Save');
			yield* session.press(undo);
			expect((yield* records).map(({ name }) => name)).toEqual(['Post']);
			expect(yield* read('password')).toBe(FIRST);
		})
	));

test('the first value of a secret says nothing of a former one, and Undo empties the field again', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* openPost();
			const emptying = yield* open('/mailboxes/info/edit');
			yield* emptying.press(remove);
			yield* emptying.submit('Save');

			const session = yield* open('/mailboxes/info/edit');
			yield* session.type(input('Recovery code (optional)'), CODE);
			yield* session.submit('Save');
			expect(yield* read('recovery')).toBe(CODE);
			expect(session.root.text()).not.toContain(LASTS);
			yield* session.press(button('Undo'));
			expect(yield* read('recovery')).toBeNull();
		})
	));

const pickDoor = (session: Session, name: string) =>
	Effect.andThen(
		session.press(picker('Door')),
		session.press(HtmlLocator.role('option', { name }))
	);

const withDoorCode = Effect.fn(function* () {
	const post = yield* openPost();
	const { client } = post;
	const doorCode = plainSecret('Mailbox', 'info', CODE);
	yield* client.UpdateMailbox({ id: 'info', revision: 1, changes: { door: 'code', doorCode } });
	return post;
});

test('a secret that leaves its use in the form and comes back keeps its value', () =>
	run(
		Effect.gen(function* () {
			const { open, read, records } = yield* withDoorCode();
			const session = yield* open('/mailboxes/info/edit');
			yield* pickDoor(session, 'Key');
			yield* session.expect(input('Door code')).toBeAbsent();
			yield* pickDoor(session, 'Code');
			yield* session.expect(input('Door code')).toHaveValue('');
			yield* session.type(input('Name (optional)'), 'Post');
			yield* session.submit('Save');
			expect((yield* records)[0]).toMatchObject({ name: 'Post', door: 'code' });
			expect(yield* read('doorCode')).toBe(CODE);

			const again = yield* open('/mailboxes/info/edit');
			yield* again.type(input('Door code'), NEW);
			yield* pickDoor(again, 'Key');
			yield* again.submit('Save');
			yield* again.expect(button('Undo')).toBeAbsent();
			expect(again.root.text()).toContain(LASTS);
			expect((yield* records)[0]).toMatchObject({ door: 'key', doorCode: null });
			expect(yield* read('doorCode')).toBeNull();
		})
	));

test('the way back to a day says of each secret whether it stays or is emptied', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* withDoorCode();
			const session = yield* open('/mailboxes/info');
			yield* session.press(HtmlLocator.role('button', { name: /^Go back to this/ }));
			const asked = () => textsOf(session, surface).join();
			expect(asked()).toContain('Door code will become empty.');
			expect(asked()).not.toContain('will stay');
			const tick = within(HtmlLocator.role('checkbox', { name: /^Door/ }));
			yield* session.press(tick);
			expect(asked()).toContain('Door code will stay as it is today.');
			expect(asked()).not.toContain('will become empty');
			yield* session.press(tick);
			yield* session.press(within(HtmlLocator.role('button', { name: /^Bring back/ })));
			yield* session.expect(button('Undo')).toBeAbsent();
			expect(yield* read('doorCode')).toBeNull();
		})
	));

test('a text that looks like a mark is refused at its field', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* openPost();
			const session = yield* open('/mailboxes/info/edit');
			yield* session.type(input('Password'), 'sealed.D+mR/QQRtkJ1jbzQ');
			yield* session.submit('Save');
			expect(session.root.text()).toContain('This text only says that one is set.');
			expect(yield* read('password')).toBe(FIRST);
		})
	));

test('a person sees whether a secret is set, types a new one, and removes one that may be empty', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* openPost();
			const session = yield* open('/mailboxes/info');
			expect(facts(session).filter((text) => text.startsWith('Set'))).toHaveLength(2);

			yield* session.pressButton('Edit');
			const password = input('Password');
			yield* session.expect(password).toHaveAttribute('type', 'password');
			yield* session.expect(password).toHaveAttribute('autocomplete', 'new-password');
			yield* session.expect(password).toHaveAttribute('placeholder', false);
			yield* session.expect(remove).toExist();
			yield* session.expect(within(button('Remove the password'))).toBeAbsent();
			yield* session.expect(password).toHaveValue('');
			expect(
				textsOf(session, surface)
					.join()
					.match(/Leave empty to keep it\./g)
			).toHaveLength(2);
			yield* session.type(input('Name (optional)'), 'Post');
			yield* session.submit('Save');
			expect(yield* read('password')).toBe(FIRST);
			expect(yield* read('recovery')).toBe(CODE);

			yield* session.pressButton('Edit');
			yield* session.type(password, NEW);
			yield* session.press(remove);
			const asked = textsOf(session, surface).join();
			expect(asked).toContain('Will replace the old one when you save.');
			expect(asked).toContain('Will be removed when you save.');
			expect(asked).not.toContain('Leave empty');
			yield* session.submit('Save');
			yield* session.expect(surface).toBeAbsent();
			expect(yield* read('password')).toBe(NEW);
			expect(yield* read('recovery')).toBeNull();
			const page = yield* open('/mailboxes/info');
			expect(facts(page).filter((text) => text === 'Empty')).toHaveLength(1);
			const told = history(page);
			expect(told).toContain('Password: Changed');
			expect(told).toContain('Recovery code: Removed');
			expect(told).toContain('Password: Opened');
			expect(told).not.toContain('Quagmire');
			yield* page.pressButton('Edit');
			expect(textsOf(page, surface).join()).toContain('Empty');
			yield* page.expect(remove).toBeAbsent();
			yield* page.type(input('Recovery code (optional)'), NEW);
			expect(textsOf(page, surface).join()).not.toContain('Will replace');
		})
	));

test('each reading stands in the history, without the name of a field that a person may not see', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* withDoorCode();
			expect(yield* read('doorCode')).toBe(CODE);
			expect(yield* read('password')).toBe(FIRST);
			const office = history(yield* open('/mailboxes/info'));
			expect(office).toContain('Door code: Opened');
			expect(office).toContain('Password: Opened');
			const session = yield* open('/mailboxes/info', RECEPTION);
			expect(facts(session).filter((text) => text.startsWith('Set'))).toEqual(['Set', 'Set']);
			const told = history(session);
			expect(told).toContain('Opened a field that you cannot see');
			expect(told).toContain('Password: Opened');
			expect(told).not.toContain('Door code');
		})
	));

test('a person who changes their mind keeps the secret', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* openPost();
			const session = yield* open('/mailboxes/info/edit');
			yield* session.press(remove);
			yield* session.press(
				within(HtmlLocator.role('button', { name: 'Undo the removal of the recovery code' }))
			);
			yield* session.type(input('Password'), NEW);
			yield* session.type(input('Password'), '');
			yield* session.type(input('Name (optional)'), 'Post');
			yield* session.submit('Save');
			expect([yield* read('password'), yield* read('recovery')]).toEqual([FIRST, CODE]);
		})
	));

test('an own action asks for the secret and sends nothing that the page shows', () =>
	run(
		Effect.gen(function* () {
			const { open, read } = yield* openPost();
			const session = yield* open('/mailboxes/info');
			yield* session.pressButton('Set password');
			yield* session.submit('Set password');
			yield* session.expect(within(Locator.text('Enter a password.'))).toExist();
			expect(yield* read('password')).toBe(FIRST);
			yield* session.type(input('Password'), NEW);
			yield* session.submit('Set password');
			expect(yield* read('password')).toBe(NEW);
		})
	));

test('a new record and a copy need a secret of their own', () =>
	run(
		Effect.gen(function* () {
			const { open, read, records } = yield* openPost();
			const session = yield* open('/mailboxes/new?copy=info');
			yield* session.expect(input('Password')).toHaveValue('');
			yield* session.expect(input('Password')).toHaveAttribute('placeholder', false);
			yield* session.submit('Create mailbox');
			yield* session.expect(within(Locator.text('Enter a password.'))).toExist();
			yield* session.type(input('Password'), NEW);
			yield* session.submit('Create mailbox');
			const made = (yield* records).find(({ id }) => id !== 'info');
			expect(yield* read('password', made?.id)).toBe(NEW);
			expect(yield* read('recovery', made?.id)).toBeNull();
		})
	));

test('page and form close a secret that the server cannot open, and say why', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openPost({ closed: true });
			const session = yield* open('/mailboxes/info');
			expect(facts(session).filter((text) => text === `Set${LOCKED}`)).toHaveLength(2);
			yield* session.pressButton('Edit');
			for (const title of ['Password', 'Recovery code']) {
				yield* session.expect(input(title)).toHaveAttribute('readonly', '');
				yield* session.expect(input(title)).toHaveValue('Set');
			}
			expect(textsOf(session, surface).join()).toContain(CLOSED);
			yield* session.expect(remove).toBeAbsent();
			yield* session.type(input('Name (optional)'), 'Post');
			yield* session.submit('Save');
			expect(textsOf(session, alert)).toEqual([]);
			const found = yield* client.MailboxDetails({ id: 'info' });
			expect(found?.record).toMatchObject({ name: 'Post' });
		})
	));

test.each([
	['a new record', '/mailboxes/new', 2],
	['the action of a row', '/mailboxes', 1]
])('%s closes each secret while the server cannot save one', (_, url, secrets) =>
	run(
		Effect.gen(function* () {
			for (const closed of [true, false]) {
				const { open } = yield* openPost({ closed });
				const session = yield* open(url);
				if (url === '/mailboxes') {
					yield* session.press(HtmlLocator.role('button', { name: 'Actions for Info' }));
					yield* session.press(HtmlLocator.role('menuitem', { name: 'Set password' }));
				}
				const said = textsOf(session, surface).join().split(CLOSED).length - 1;
				expect(said).toBe(closed ? secrets : 0);
				const typed = session.root.all(within(Locator.attr('type', 'password')));
				expect(typed).toHaveLength(closed ? 0 : secrets);
			}
		})
	)
);

test('going back brings the name back and keeps the secret of today', () =>
	run(
		Effect.gen(function* () {
			const { client, open, read } = yield* openPost();
			const session = yield* open('/mailboxes/info/edit');
			yield* session.type(input('Password'), NEW);
			yield* session.type(input('Name (optional)'), 'Post');
			yield* session.submit('Save');
			yield* session.press(HtmlLocator.role('button', { name: /^Go back to this/ }));
			expect(textsOf(session, surface).join()).toContain('Password will stay as it is today.');
			yield* session.press(within(HtmlLocator.role('button', { name: /^Bring back/ })));
			const found = yield* client.MailboxDetails({ id: 'info' });
			expect(found?.record).toMatchObject({ name: 'Info' });
			expect(yield* read('password')).toBe(NEW);
		})
	));

test('a file of the list has no column for a secret', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openPost();
			const session = yield* open('/mailboxes');
			yield* session.press(HtmlLocator.role('button', { name: /^Export/ }));
			yield* session.until(
				Effect.repeat(Effect.andThen(session.wait('1 second'), session.answered), {
					until: () => saved.length > 0
				}).pipe(Effect.asVoid, Effect.orDie)
			);
			const [head] = yield* linesSaved(saved);
			expect(head).toContain('Name');
			expect(head).not.toContain('Password');
			expect(head).not.toContain('Recovery code');
		})
	));

const kitFor = async () => {
	const bound = bindFields(PostAdmin, fieldTypes);
	await bound.load(Mailboxes);
	const setup = {
		panel: PostAdmin,
		fieldTypes,
		bound,
		routes: { base: () => '' },
		personOf: personWith,
		holds: (id: string) => holds(personWith(id)),
		cellsOf: () => ({})
	} as unknown as Parameters<typeof kitOf>[0];
	return kitOf(setup, entryOf(setup, Mailboxes));
};

test('an import fills in no secret, and says so when a new record needs one', async () => {
	const { targets, closed, required } = takesOf(await kitFor(), '1');
	expect(targets.map(({ field }) => field.id)).toEqual(['id', 'name', 'door']);
	expect(
		closed.flatMap(({ title, why }) => (why.startsWith('It holds a secret') ? [title] : []))
	).toEqual(['Password', 'Recovery code', 'Door code']);
	expect(required).toEqual([{ id: 'password', title: 'Password', isClosed: true }]);
});
