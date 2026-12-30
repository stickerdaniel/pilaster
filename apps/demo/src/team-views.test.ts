import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeAll, expect, test } from 'vitest';
import type { SavedView } from '#repo/core/internal';
import { OtherTabs } from '#repo/ui/internal';
import { MayChangeRooms } from './acting.ts';
import { generateFixtures } from './fixtures.ts';
import { persons } from './persons.ts';
import { Repairs } from './repairs/Repairs.ts';
import { button, visit } from './testing/app.ts';
import { input, within } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [ADA, BEN, CEM, READER] = ['1', '4', '5', '10'] as const;

type Demo = Effect.Success<ReturnType<typeof startDemo>>;
type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const { access, sharesViews, update } = Repairs;
const define = (changes: object) => Object.assign(Object.getPrototypeOf(Repairs), changes);
afterEach(() => void define({ access, sharesViews, update }));

const run = <A, E>(scenario: (demo: Demo) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(startDemo(few), scenario)));

const nameOf = (person: string) => persons.find(({ id }) => id === person)?.name ?? '';
const freshStore = Effect.provide(
	KeyValueStore.KeyValueStore,
	Layer.fresh(KeyValueStore.layerMemory)
);

const opens = Effect.fn(function* (
	{ url: api }: Demo,
	person: string,
	url: string,
	store?: KeyValueStore.KeyValueStore
) {
	const session = yield* visit(api, {
		url,
		person,
		measured: true,
		store: store ?? (yield* freshStore)
	});
	yield* session.answered;
	return session;
});

const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const follow = (session: Session, href: string) =>
	Effect.andThen(session.follow(href), session.answered);
const halfAMinute = (session: Session) =>
	Effect.andThen(session.wait('30 seconds'), session.answered);
const textsOf = (session: Session, target: Target) =>
	session.root.all(target).map((node) => Locator.textOf(node).replace(/\s+/g, ' ').trim());
const isThere = (session: Session, target: Target) => session.root.all(target).length > 0;

const dialog = HtmlLocator.role('dialog', { name: /view/ });
const inDialog = (target: Target) => Locator.inside(dialog, target);
const item = (name: string | RegExp) => HtmlLocator.role('menuitem', { name });
const box = inDialog(HtmlLocator.role('checkbox', { name: 'For everybody who can open Repairs' }));
const toast = Locator.attr('data-slot', 'toast');
const menu = HtmlLocator.role('navigation', { name: 'Menu' });
const inMenu = (name: string) => Locator.inside(menu, HtmlLocator.role('link', { name }));
const viewName = Locator.attr('data-slot', 'view-name');
const notice = Locator.inside(Locator.tag('main'), HtmlLocator.role('status'));
const line = (name: string) => inDialog(HtmlLocator.role('group', { name }));
const tick = (name: string) => inDialog(HtmlLocator.role('checkbox', { name }));
const linesIn = (session: Session) =>
	session.root.all(inDialog(HtmlLocator.role('group'))).map((node) => Locator.textOf(node));
const columnsIn = (session: Session) =>
	textsOf(session, HtmlLocator.role('columnheader')).filter(
		(title) => title && title !== 'Actions'
	);
const addressOf = ({ history }: Session) =>
	new URL(history.entries()[history.index()] ?? '', 'http://localhost').searchParams;
const offersIn = (session: Session) =>
	['Save view', 'Save', 'Save as new', 'Reset'].filter((name) => isThere(session, button(name)));

const goTo = Effect.fn(function* (session: Session, link: Target) {
	const [node] = session.root.all(link);
	const href = node && 'attrs' in node ? node.attrs?.['href'] : undefined;
	expect(href).toBeDefined();
	yield* follow(session, String(href));
});
const nameIt = Effect.fn(function* (session: Session, name: string, submit = 'Save view') {
	yield* session.type(inDialog(HtmlLocator.label('Name')), name);
	yield* press(session, inDialog(button(submit)));
});
const pickOf = Effect.fn(function* (session: Session, name: string, action: string | RegExp) {
	yield* press(session, button(`View "${name}"`));
	yield* press(session, item(action));
});

const view = (id: string, more: Partial<SavedView> = {}): SavedView => ({
	id,
	name: `View ${id}`,
	resource: 'Repairs',
	search: '',
	filters: { cost: [{ to: 200 }] },
	sort: null,
	...more
});
const teamOf = Effect.fn(function* ({ clientOf }: Demo, person: string = ADA) {
	const client = yield* clientOf(person);
	return (yield* client.PilasterPulse({ desk: null, team: null })).team?.views ?? [];
});
const ownOf = Effect.fn(function* ({ clientOf }: Demo, person: string) {
	const client = yield* clientOf(person);
	return (yield* client.PilasterPulse({ desk: null })).desk?.views ?? [];
});
const shares = Effect.fn(function* (demo: Demo, person: string, view: SavedView) {
	const client = yield* demo.clientOf(person);
	const held = (yield* teamOf(demo, person)).find(({ id }) => id === view.id);
	yield* client.PilasterShareViews({
		change: { _tag: 'KeepView', view, replaces: held?.version ?? null }
	});
});
const drops = Effect.fn(function* (demo: Demo, person: string, id: string) {
	const client = yield* demo.clientOf(person);
	const held = (yield* teamOf(demo, person)).find((view) => view.id === id);
	yield* client.PilasterShareViews({
		change: { _tag: 'DropView', view: { id, resource: 'Repairs' }, replaces: held?.version ?? 0 }
	});
});

const OPEN = '/repairs?cost=..200&saved_view=team.one';
const at = (query: string) => `/repairs?${query}&saved_view=team.one`;

beforeAll(() =>
	run((demo) =>
		Effect.gen(function* () {
			const session = yield* opens(demo, ADA, '/repairs?internal=false');
			const comes = Effect.fn(function* (target: Target) {
				for (let tries = 0; tries < 1000 && !isThere(session, target); tries += 1) {
					yield* Effect.promise(() => pause(20));
					yield* session.settled;
				}
			});
			yield* comes(button('Save view'));
			yield* session.click(button('Save view'));
			yield* comes(dialog);
			yield* press(session, inDialog(button('Cancel')));
			yield* shares(demo, ADA, view('one'));
			yield* follow(session, OPEN);
			yield* halfAMinute(session);
			yield* follow(session, at('cost=..500'));
			yield* shares(demo, BEN, view('one', { filters: { cost: [{ to: 300 }] } }));
			yield* comes(button('Save'));
			yield* session.click(button('Save'));
			yield* comes(HtmlLocator.role('dialog', { name: /changed this view/ }));
		})
	)
);

test('a view for everybody comes to a colleague within 30 seconds, with the same search, filters, order and columns', () =>
	run((demo) =>
		Effect.gen(function* () {
			const ben = yield* opens(demo, BEN, '/repairs');
			const ada = yield* opens(demo, ADA, '/repairs?search=a&internal=false&sort=cost.desc');
			yield* press(ada, button('Columns'));
			yield* press(ada, HtmlLocator.label('Trades'));
			yield* press(ada, button('Columns'));
			const [rows, columns] = [ada.rows(), columnsIn(ada)];
			yield* press(ada, button('Save view'));
			expect(textsOf(ada, dialog).join()).toContain(
				'They will also see the words you searched for.'
			);
			yield* press(ada, box);
			yield* nameIt(ada, 'Costly in public');
			expect(textsOf(ada, viewName)).toEqual(['Costly in public']);
			expect(ada.rows()).toEqual(rows);
			expect(yield* ownOf(demo, ADA)).toEqual([]);

			yield* halfAMinute(ben);
			yield* goTo(ben, inMenu('Costly in public'));
			expect(ben.rows()).toEqual(rows);
			expect(columnsIn(ben)).toEqual(columns);
			expect(textsOf(ben, viewName)).toEqual(['Costly in public']);
			yield* press(ben, button('View "Costly in public"'));
			expect(textsOf(ben, HtmlLocator.role('menu')).join()).toContain(
				`Shared, saved by ${nameOf(ADA)} on`
			);
		})
	));

test('a view without the tick stays with the person who saved it', () =>
	run((demo) =>
		Effect.gen(function* () {
			const ada = yield* opens(demo, ADA, '/repairs?internal=false');
			yield* press(ada, button('Save view'));
			yield* nameIt(ada, 'Mine');
			expect(yield* teamOf(demo)).toEqual([]);
			expect(yield* ownOf(demo, ADA)).toMatchObject([{ name: 'Mine' }]);
		})
	));

test('a person without the right has no box, reads who may change the view, and saves it as a new one', () => {
	define({ sharesViews: MayChangeRooms });
	return run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const reader = yield* opens(demo, READER, '/repairs');
			yield* goTo(reader, inMenu('Cheap'));
			expect(isThere(reader, button('View "Cheap"'))).toBe(false);
			yield* follow(reader, at('cost=..500'));
			expect(textsOf(reader, viewName)).toEqual([
				'Cheap, changed. Only people who may share views of repairs can change it.'
			]);
			expect(offersIn(reader)).toEqual(['Save as new', 'Reset']);
			yield* press(reader, button('Save as new'));
			expect(isThere(reader, box)).toBe(false);
			yield* nameIt(reader, 'My own');
			expect(textsOf(reader, viewName)).toEqual(['My own']);
			expect(yield* ownOf(demo, READER)).toMatchObject([
				{ name: 'My own', filters: { cost: [{ to: 500 }] } }
			]);
			expect(yield* teamOf(demo)).toMatchObject([{ filters: { cost: [{ to: 200 }] } }]);
		})
	);
});

test('two people who changed different settings lose none, and the second one reads whose change is in it', () =>
	run((demo) =>
		Effect.gen(function* () {
			const start = view('one', { name: 'Cheap', columns: ['title', 'cost'] });
			yield* shares(demo, ADA, start);
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* shares(demo, BEN, {
				...start,
				filters: { ...start.filters, internal: [false] },
				columns: ['title', 'cost', 'due']
			});
			yield* press(cem, button('Save'));
			expect(isThere(cem, dialog)).toBe(false);
			expect(textsOf(cem, toast).join()).toContain(
				`Saved. The change of ${nameOf(BEN)} is in it too.`
			);
			expect(yield* teamOf(demo)).toMatchObject([
				{
					savedBy: nameOf(CEM),
					filters: { cost: [{ to: 500 }], internal: [false] },
					columns: ['title', 'cost', 'due']
				}
			]);
			expect(addressOf(cem).get('internal')).toBe('false');
			expect(columnsIn(cem)).toHaveLength(3);
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
		})
	));

test('columns that only the other person changed are named in the message and in the question', () =>
	run((demo) =>
		Effect.gen(function* () {
			const start = view('one', { name: 'Cheap', columns: ['title', 'cost'] });
			yield* shares(demo, ADA, start);
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* shares(demo, BEN, { ...start, columns: ['title', 'cost', 'due'] });
			yield* press(cem, button('Save'));
			expect(textsOf(cem, toast).join()).toContain(
				`Saved. The change of ${nameOf(BEN)} is in it too.`
			);
			yield* follow(cem, at('cost=..400'));
			yield* shares(demo, BEN, {
				...start,
				filters: { cost: [{ to: 300 }] },
				columns: ['title', 'cost']
			});
			yield* press(cem, button('Save'));
			expect(textsOf(cem, dialog).join()).toContain(`Only ${nameOf(BEN)} changed the rest.`);
			expect(textsOf(cem, dialog).join()).toContain('without Due on');
			yield* press(cem, inDialog(button('Replace 1 value')));
			expect(yield* teamOf(demo)).toMatchObject([
				{ filters: { cost: [{ to: 400 }] }, columns: ['title', 'cost'] }
			]);
		})
	));

test('two people who chose the same value are asked nothing', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 500 }] } }));
			yield* press(cem, button('Save'));
			expect(isThere(cem, dialog)).toBe(false);
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
			expect(textsOf(cem, toast).join()).not.toContain('is in it too');
		})
	));

test('a value that both changed is replaced only after the person read it, and what only the other changed stays', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* shares(
				demo,
				BEN,
				view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }], internal: [false] } })
			);
			yield* press(cem, button('Save'));
			const [text = ''] = textsOf(cem, dialog);
			expect(text).toContain(`${nameOf(BEN)} changed this view at`);
			expect(text).toContain(
				`You both changed Cost in coins. Only ${nameOf(BEN)} changed the rest.`
			);
			expect(text).toMatch(/The team will lose "up to .*300.*" and keep the rest\./);
			expect(linesIn(cem)).toHaveLength(2);
			yield* cem.expect(tick('Cost in coins')).toBeChecked();
			yield* cem.expect(tick('Internal')).toBeChecked(false);
			expect(yield* teamOf(demo)).toMatchObject([{ savedBy: nameOf(BEN) }]);

			yield* press(cem, inDialog(button('Cancel')));
			expect(yield* teamOf(demo)).toMatchObject([{ savedBy: nameOf(BEN) }]);
			expect(textsOf(cem, viewName)).toEqual(['Cheap, changed']);

			yield* press(cem, button('Save'));
			yield* press(cem, inDialog(button('Replace 1 value')));
			expect(isThere(cem, dialog)).toBe(false);
			expect(yield* teamOf(demo)).toMatchObject([
				{ savedBy: nameOf(CEM), filters: { cost: [{ to: 500 }], internal: [false] } }
			]);
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
			expect(addressOf(cem).get('internal')).toBe('false');
		})
	));

test('a third person who saves while the dialog is open is not run over', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* press(cem, button('Save'));
			yield* shares(demo, ADA, view('one', { name: 'Cheap', filters: { cost: [{ to: 400 }] } }));
			yield* press(cem, inDialog(button('Replace 1 value')));
			expect(yield* teamOf(demo)).toMatchObject([{ savedBy: nameOf(ADA) }]);
			const [text = ''] = textsOf(cem, dialog);
			expect(text).toContain(`${nameOf(ADA)} changed this view at`);
			expect(text).toContain('nothing is saved yet');
			expect(textsOf(cem, line('Cost in coins')).join()).toContain('400');
			yield* press(cem, inDialog(button('Replace 1 value')));
			expect(yield* teamOf(demo)).toMatchObject([
				{ savedBy: nameOf(CEM), filters: { cost: [{ to: 500 }] } }
			]);
		})
	));

test('the person keeps the saved value by clearing its box', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500&internal=false'));
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* press(cem, button('Save'));
			expect(textsOf(cem, dialog).join()).toContain('Only you changed Internal.');
			yield* press(cem, tick('Cost in coins'));
			yield* press(cem, inDialog(button('Replace 1 value')));
			expect(yield* teamOf(demo)).toMatchObject([
				{ filters: { cost: [{ to: 300 }], internal: [false] } }
			]);
		})
	));

test('a person who changed nothing reads who changed the view, and a press takes the new one', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* halfAMinute(cem);
			expect(textsOf(cem, viewName)).toEqual([`Cheap, changed by ${nameOf(BEN)}`]);
			expect(offersIn(cem)).toEqual(['Save as new', 'Reset']);
			yield* press(cem, button('Reset'));
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
			expect(addressOf(cem).get('cost')).toBe('..300');
		})
	));

test('a tab that is loaded again still knows which value the other person changed', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const store = yield* freshStore;
			yield* opens(demo, CEM, OPEN, store);
			yield* shares(
				demo,
				BEN,
				view('one', { name: 'Cheap', filters: { cost: [{ to: 200 }], internal: [false] } })
			);
			const again = yield* opens(demo, CEM, at('cost=..500'), store);
			yield* halfAMinute(again);
			yield* press(again, button('Save'));
			expect(yield* teamOf(demo)).toMatchObject([
				{ savedBy: nameOf(CEM), filters: { cost: [{ to: 500 }], internal: [false] } }
			]);
		})
	));

test('a second tab that opens the newer view hides no change from the first tab', () =>
	run((demo) =>
		Effect.gen(function* () {
			const store = yield* freshStore;
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN, store);
			yield* follow(cem, at('cost=..500'));
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* opens(demo, CEM, at('cost=..300'), store);
			const written: Record<string, Record<string, unknown>> = {};
			for (const key of yield* store.keys)
				if (key.startsWith(`signed-in/${CEM}/`))
					written[key.slice(`signed-in/${CEM}/`.length)] = JSON.parse(
						(yield* store.get(key)) ?? '{}'
					);
			yield* cem.play.mounted(OtherTabs, written);
			yield* cem.answered;
			yield* press(cem, button('Save'));
			expect(textsOf(cem, dialog).join()).toContain('You both changed Cost in coins.');
			expect(yield* teamOf(demo)).toMatchObject([{ savedBy: nameOf(BEN) }]);
		})
	));

test('a view that somebody removed meanwhile keeps its name on the page, and nothing is replaced', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* drops(demo, BEN, 'one');
			yield* press(cem, button('Save'));
			expect(textsOf(cem, dialog).join()).toContain('The team no longer has it.');
			expect(textsOf(cem, viewName)).toEqual(['Cheap, removed']);
			yield* cem.expect(inDialog(button('Save as new'))).toExist();
			yield* press(cem, inDialog(button('Cancel')));
			expect(offersIn(cem)).toEqual(['Save as new']);
			expect(addressOf(cem).get('cost')).toBe('..500');
			expect(yield* teamOf(demo)).toEqual([]);
		})
	));

test('a removed view is gone for everybody, and Undo brings it back to everybody', () =>
	run((demo) =>
		Effect.gen(function* () {
			const kept = view('one', { name: 'Cheap', filters: { cost: [{ to: 200 }] } });
			yield* shares(demo, ADA, kept);
			const ben = yield* opens(demo, BEN, '/rooms');
			const cem = yield* opens(demo, CEM, OPEN);
			yield* pickOf(cem, 'Cheap', 'Remove');
			expect(textsOf(cem, toast).join()).toContain('Cheap removed for everybody');
			expect(textsOf(cem, viewName)).toEqual([]);
			expect(offersIn(cem)).toEqual(['Save view']);
			yield* halfAMinute(ben);
			yield* ben.expect(inMenu('Cheap')).toBeAbsent();
			yield* press(cem, button('Undo'));
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
			expect(yield* teamOf(demo)).toMatchObject([kept]);
			yield* halfAMinute(ben);
			yield* ben.expect(inMenu('Cheap')).toExist();
		})
	));

test('the keys bring a removed view back to everybody, and then the value of the save before it', () =>
	run((demo) =>
		Effect.gen(function* () {
			const repair = set.repairs.find(({ archived, internal }) => !archived && !internal);
			const id = String(repair?.id);
			const titleNow = Effect.map(
				demo.client.RepairDetails({ id }),
				(found) => found?.record.title
			);
			const kept = view('one', { name: 'Cheap' });
			yield* shares(demo, ADA, kept);
			const cem = yield* opens(demo, CEM, `/repairs/${id}/edit`);
			const undoKeys = Effect.andThen(cem.press('z', { code: 'KeyZ', ctrl: true }), cem.answered);
			yield* cem.type(input('Title'), 'Another title');
			yield* press(cem, within(button('Save')));
			yield* follow(cem, OPEN);
			yield* pickOf(cem, 'Cheap', 'Remove');
			expect(yield* teamOf(demo)).toEqual([]);
			yield* undoKeys;
			expect(yield* teamOf(demo)).toMatchObject([kept]);
			expect(yield* titleNow).toBe('Another title');
			yield* undoKeys;
			expect(yield* titleNow).toBe(repair?.title);
			expect(yield* teamOf(demo)).toMatchObject([kept]);
		})
	));

test('a view that changed meanwhile is not removed before the person read the change', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* pickOf(cem, 'Cheap', 'Remove');
			expect(textsOf(cem, toast).join()).toContain(
				`Cheap was not removed${nameOf(BEN)} changed it at`
			);
			expect(yield* teamOf(demo)).toHaveLength(1);
			yield* pickOf(cem, 'Cheap', 'Remove');
			expect(yield* teamOf(demo)).toEqual([]);
		})
	));

test('a view moves to everybody and back to one person', () =>
	run((demo) =>
		Effect.gen(function* () {
			const ada = yield* opens(demo, ADA, '/repairs?cost=..200');
			yield* press(ada, button('Save view'));
			yield* nameIt(ada, 'Cheap');
			yield* pickOf(ada, 'Cheap', /^For everybody/);
			expect(yield* teamOf(demo)).toMatchObject([
				{ name: 'Cheap', filters: { cost: [{ to: 200 }] } }
			]);
			expect(yield* ownOf(demo, ADA)).toEqual([]);
			expect(textsOf(ada, viewName)).toEqual(['Cheap']);
			expect(textsOf(ada, inMenu('Cheap'))).toEqual(['Cheap']);
			yield* pickOf(ada, 'Cheap', /^Only for me/);
			expect(yield* teamOf(demo)).toEqual([]);
			expect(yield* ownOf(demo, ADA)).toMatchObject([{ name: 'Cheap' }]);
			expect(textsOf(ada, viewName)).toEqual(['Cheap']);
			expect(textsOf(ada, inMenu('Cheap'))).toEqual(['Cheap']);
			expect(offersIn(ada)).toEqual([]);
		})
	));

test('a new name reaches everybody and keeps the filters that somebody else saved meanwhile', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* press(cem, button('View "Cheap"'));
			yield* press(cem, item('Rename'));
			expect(textsOf(cem, dialog).join()).toContain('The team will see the new name.');
			yield* shares(demo, BEN, view('one', { name: 'Cheap', filters: { cost: [{ to: 300 }] } }));
			yield* nameIt(cem, 'Cheaper', 'Rename');
			expect(yield* teamOf(demo)).toMatchObject([
				{ name: 'Cheaper', filters: { cost: [{ to: 300 }] } }
			]);

			yield* press(cem, button('View "Cheaper"'));
			yield* press(cem, item('Rename'));
			yield* shares(demo, BEN, view('one', { name: 'Bargains', filters: { cost: [{ to: 300 }] } }));
			yield* nameIt(cem, 'Cheapest', 'Rename');
			expect(textsOf(cem, inDialog(HtmlLocator.role('alert'))).join()).toContain(
				`${nameOf(BEN)} has named it "Bargains".`
			);
			expect(yield* teamOf(demo)).toMatchObject([{ name: 'Bargains' }]);
			yield* press(cem, inDialog(button('Rename')));
			expect(yield* teamOf(demo)).toMatchObject([{ name: 'Cheapest' }]);
		})
	));

test('a person from whom a filter is hidden reads that, cannot change the view, and saves it as a new one', () => {
	define({
		access: {
			...access,
			cost: { hidden: ({ person }: { person: { id: string } }) => person.id === CEM }
		}
	});
	return run((demo) =>
		Effect.gen(function* () {
			yield* shares(
				demo,
				ADA,
				view('one', { name: 'Cheap', filters: { cost: [{ to: 200 }], internal: [false] } })
			);
			yield* shares(
				demo,
				ADA,
				view('two', { name: 'By cost', filters: {}, sort: { by: 'cost', descending: true } })
			);
			const cem = yield* opens(demo, CEM, '/rooms');
			yield* goTo(cem, inMenu('Cheap'));
			expect(addressOf(cem).has('cost')).toBe(false);
			expect(addressOf(cem).get('internal')).toBe('false');
			expect(textsOf(cem, notice).join()).toContain(
				'This view also filters by Cost in coins, which is closed to you.'
			);
			expect(isThere(cem, button('View "Cheap"'))).toBe(false);
			yield* follow(cem, at('internal=true'));
			expect(textsOf(cem, viewName)).toEqual([
				'Cheap, changed. A part of it is closed to you, so you cannot change it.'
			]);
			expect(offersIn(cem)).toEqual(['Save as new', 'Reset']);
			yield* press(cem, button('Save as new'));
			yield* nameIt(cem, 'Internal ones');
			expect(yield* ownOf(demo, CEM)).toMatchObject([{ filters: { internal: [true] } }]);

			yield* goTo(cem, inMenu('By cost'));
			expect(isThere(cem, button('View "By cost"'))).toBe(false);
			expect(yield* teamOf(demo)).toMatchObject([
				{ filters: { cost: [{ to: 200 }], internal: [false] } },
				{ sort: { by: 'cost', descending: true } }
			]);
		})
	);
});

test('a list that shares no views has no box and shows no shared view', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const store = yield* freshStore;
			const before = yield* opens(demo, BEN, '/repairs?internal=false', store);
			yield* before.expect(inMenu('Cheap')).toExist();
			define({ sharesViews: undefined });
			const ben = yield* opens(demo, BEN, '/repairs?internal=false', store);
			yield* ben.expect(inMenu('Cheap')).toBeAbsent();
			yield* press(ben, button('Save view'));
			expect(isThere(ben, box)).toBe(false);
			expect(textsOf(ben, dialog).join()).toContain('Only you will see it.');
		})
	));

test('the 201st shared view is refused with a reason, and the form keeps the name', () =>
	run((demo) =>
		Effect.gen(function* () {
			const client = yield* demo.clientOf(ADA);
			yield* Effect.forEach(
				Array.from({ length: 200 }, (_, index) => view(`v${index}`)),
				(each) =>
					client.PilasterShareViews({ change: { _tag: 'KeepView', view: each, replaces: null } }),
				{ discard: true }
			);
			const ben = yield* opens(demo, BEN, '/repairs?internal=false');
			yield* press(ben, button('Save view'));
			yield* press(ben, box);
			yield* nameIt(ben, 'One more');
			expect(textsOf(ben, dialog).join()).toContain(
				'A panel holds at most 200 shared views. Remove one first.'
			);
			expect(yield* teamOf(demo)).toHaveLength(200);
		})
	));

test('a save whose answer got lost counts once and asks nothing', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap' }));
			const cem = yield* opens(demo, CEM, OPEN);
			yield* follow(cem, at('cost=..500'));
			yield* demo.dropReplyTo('PilasterShareViews');
			yield* cem.click(button('Save'));
			for (let second = 0; second < 20; second += 1) yield* cem.wait('1 second');
			yield* cem.answered;
			expect(isThere(cem, dialog)).toBe(false);
			expect(textsOf(cem, viewName)).toEqual(['Cheap']);
			expect(yield* teamOf(demo)).toMatchObject([
				{ savedBy: nameOf(CEM), filters: { cost: [{ to: 500 }] } }
			]);
		})
	));

test('the search finds a shared view, and an own view of the same ID stands beside it', () =>
	run((demo) =>
		Effect.gen(function* () {
			yield* shares(demo, ADA, view('one', { name: 'Cheap for all' }));
			const client = yield* demo.clientOf(BEN);
			yield* client.PilasterArrange({
				id: BEN,
				changes: [
					{
						_tag: 'KeepView',
						view: view('one', { name: 'Cheap for me', filters: { cost: [{ to: 90 }] } })
					}
				]
			});
			const ben = yield* opens(demo, BEN, '/repairs');
			yield* goTo(ben, inMenu('Cheap for me'));
			expect(addressOf(ben).get('cost')).toBe('..90');
			yield* goTo(ben, inMenu('Cheap for all'));
			expect(addressOf(ben).get('cost')).toBe('..200');
			expect(textsOf(ben, viewName)).toEqual(['Cheap for all']);
			yield* press(ben, button('Search everything'));
			yield* ben.type(HtmlLocator.role('combobox', { name: 'Search' }), 'cheap');
			yield* ben.wait('300 millis');
			yield* ben.answered;
			const found = textsOf(
				ben,
				Locator.inside(
					HtmlLocator.role('group', { name: 'Saved views' }),
					HtmlLocator.role('option')
				)
			);
			expect(found).toEqual([
				'Cheap for all Shared view of Repairs',
				'Cheap for me View of Repairs'
			]);
		})
	));
