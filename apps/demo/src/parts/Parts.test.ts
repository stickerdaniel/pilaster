import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };

const RECEPTION = '10';
type Repair = (typeof set.repairs)[number];
const partCalled = (wanted: string) => set.parts.find(({ name }) => name === wanted)?.id ?? '';
const [HINGE, FUSE, SECRET, OLD] = ['Hinge', 'Fuse', 'Master key blank', 'Fluorescent tube'].map(
	partCalled
) as [string, string, string, string];
const open = set.repairs.filter(({ archived, internal }) => !archived && !internal);
const using = (id: string) => open.find(({ partIds }) => partIds.includes(id)) as Repair;
const [target] = open as [Repair];
const pageOf = ({ id }: { readonly id: string }) => `/repairs/${id}`;
const formOf = (repair: Repair) => `${pageOf(repair)}/edit`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Demo = Effect.Success<ReturnType<typeof startDemo>>;

const shown = (text: string) => Locator.text(text, { exact: false });
const alert = HtmlLocator.role('alert');
const parts = HtmlLocator.role('combobox', { name: 'Parts (optional)' });
const box = Locator.attr('aria-label', 'Parts');
const onPage = Locator.inside(Locator.tag('dd'), Locator.tag('a'));
const textsOf = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const chips = (session: Session) =>
	textsOf(session, Locator.inside(box, Locator.attr('data-slot', 'combobox-chip')));
const offered = (session: Session) => textsOf(session, HtmlLocator.role('option'));
const links = (session: Session, name: string) =>
	textsOf(session, HtmlLocator.role('link', { name }));
const save = (session: Session) => Effect.andThen(session.click(button('Save')), session.answered);
const pick = Effect.fn(function* (session: Session, name: string) {
	yield* session.focus(parts);
	yield* session.type(parts, name);
	yield* session.press('Enter');
});
const opened = Effect.fn(function* (repair: Repair, person = '1') {
	const demo = yield* startDemo(few);
	const session = yield* visit(demo.url, { person, url: formOf(repair) });
	yield* session.answered;
	const stored = Effect.map(
		demo.client.RepairDetails({ id: repair.id }),
		(found) => found?.record.partIds
	);
	return { ...demo, session, stored };
});

test('a person chooses parts with the keyboard and reads their names on the page, in the history and in the list', () =>
	run(
		Effect.gen(function* () {
			const { session, stored } = yield* opened(target);
			expect(chips(session)).toEqual(['Hinge', 'Wood screws']);
			yield* pick(session, 'fus');
			expect(chips(session)).toEqual(['Fuse', 'Hinge', 'Wood screws']);
			yield* session.expect(shown('Was Hinge, Wood screws')).toExist();
			yield* pick(session, 'hin');
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toEqual([partCalled('Wood screws'), FUSE]);
			yield* session.expect(shown('Parts: Fuse added, Hinge removed')).toExist();
			expect([...links(session, 'Fuse'), ...links(session, 'Wood screws')]).toEqual([
				'Fuse',
				'Wood screws'
			]);
			yield* session.follow(`/repairs?q=${encodeURIComponent(target.title)}`);
			yield* session.answered;
			expect(session.rows().some((row) => row.includes('Fuse, Wood screws'))).toBe(true);
		})
	));

test('the menu of a repair narrows the list to one part, and the page of a part lists its repairs', () =>
	run(
		Effect.gen(function* () {
			const repairs = set.repairs.slice(0, 7);
			const { url } = yield* startDemo({ ...few, repairs });
			const session = yield* visit(url, { url: '/repairs' });
			yield* session.answered;
			const withHinge = repairs.filter(({ partIds }) => partIds.includes(HINGE));
			yield* session.click(button(`Actions for ${target.title}`));
			expect(textsOf(session, HtmlLocator.role('menuitem'))).toEqual(
				expect.arrayContaining(['Only Hinge', 'Only Wood screws'])
			);
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Only Hinge' }));
			yield* session.answered;
			expect(session.rows()).toHaveLength(withHinge.length);
			yield* session.expect(button('Remove the filter Parts: Hinge')).toExist();
			yield* session.click(button(`Actions for ${target.title}`));
			const left = textsOf(session, HtmlLocator.role('menuitem'));
			expect(left).toContain('Only Wood screws');
			expect(left).not.toContain('Only Hinge');

			yield* session.follow(`/parts/${HINGE}`);
			yield* session.answered;
			expect(session.rows()).toHaveLength(withHinge.length);
		})
	));

test('a repair that starts on the page of a part has this part already', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/parts/${FUSE}` });
			yield* session.answered;
			yield* session.click(button('New repair'));
			yield* session.answered;
			expect(chips(session)).toEqual(['Fuse']);
			yield* pick(session, 'hinge');
			expect(chips(session)).toEqual(['Fuse', 'Hinge']);
			yield* session.type(HtmlLocator.label('Title'), 'Doorbell is dead');
			yield* session.click(HtmlLocator.role('combobox', { name: 'Room' }));
			yield* session.click(HtmlLocator.role('option', { name: 'Amber Lab' }));
			yield* session.click(button('Create repair'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			const { entries } = yield* client.RepairPage({
				search: 'Doorbell',
				filters: {},
				sort: { by: 'title', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ record }) => record.partIds)).toEqual([[HINGE, FUSE]]);
		})
	));

test('a part that is archived meanwhile is refused by its name, and the others stay chosen', () =>
	run(
		Effect.gen(function* () {
			const { session, client, stored } = yield* opened(target);
			yield* pick(session, 'fuse');
			yield* pick(session, 'door closer');
			yield* client.ArchivePart({ id: FUSE });
			yield* save(session);
			expect(textsOf(session, alert)).toEqual([
				'Fuse can no longer be chosen. Choose another one.'
			]);
			expect(chips(session)).toEqual(['Door closer', 'Fuse', 'Hinge', 'Wood screws']);
			yield* session.click(button('Remove Fuse'));
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toEqual([...target.partIds, partCalled('Door closer')]);
		})
	));

test('an archived part stays on its repair, and comes back into the form until the save', () =>
	run(
		Effect.gen(function* () {
			const repair = using(OLD);
			const { session, stored } = yield* opened(repair);
			expect(chips(session)).toEqual(['Fluorescent tube', 'Fuse']);
			yield* session.click(button('Remove Fluorescent tube'));
			yield* pick(session, 'fluor');
			expect(chips(session)).toEqual(['Fluorescent tube', 'Fuse']);
			yield* session.expect(shown('No unsaved changes')).toExist();
			yield* session.click(button('Remove Fuse'));
			yield* save(session);
			expect(yield* stored).toEqual([OLD]);

			yield* session.follow(formOf(target));
			yield* session.answered;
			yield* session.click(parts);
			expect(offered(session)).toContain('Fuse');
			expect(offered(session)).not.toContain('Fluorescent tube');
		})
	));

test('the reception finds no trace of an internal part, and its save keeps the part', () =>
	run(
		Effect.gen(function* () {
			const repair = using(SECRET);
			const { session, stored, traffic } = yield* opened(repair, RECEPTION);
			expect(chips(session)).toEqual(['Door closer', 'Hinge']);
			yield* session.click(parts);
			expect(offered(session)).not.toContain('Master key blank');
			yield* session.click(button('Remove Hinge'));
			yield* pick(session, 'fuse');
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown('Parts: Fuse added, Hinge removed')).toExist();
			yield* session.expect(shown('Master key blank')).toBeAbsent();
			expect(traffic.map(({ answered }) => answered).join()).not.toContain('Master key blank');
			expect(yield* stored).toEqual([partCalled('Door closer'), SECRET, FUSE]);
		})
	));

test.each([
	['has not followed the other change', false],
	['has followed the other change', true]
])('a second save keeps the changes of both people when the page %s', (_, follows) =>
	run(
		Effect.gen(function* () {
			const { session, client, stored } = yield* opened(target);
			if (follows) yield* session.streamed;
			yield* pick(session, 'fuse');
			yield* client.UpdateRepair({
				id: target.id,
				revision: 1,
				changes: { partIds: { added: [SECRET], removed: [HINGE] } }
			});
			if (follows)
				yield* Effect.repeat(session.streamed, {
					until: () => textsOf(session, onPage).includes('Master key blank')
				});
			yield* save(session);
			yield* session.expect(alert).toHaveText(/ changed it while you typed\.$/);
			expect(chips(session)).toEqual(
				follows ? ['Fuse', 'Master key blank', 'Wood screws'] : ['Fuse', 'Hinge', 'Wood screws']
			);
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toEqual([partCalled('Wood screws'), SECRET, FUSE]);
		})
	)
);

const hideHinge = (client: Demo['client'], internal: boolean, revision: number) =>
	client.UpdatePart({ id: HINGE, revision, changes: { internal } });
const HINGE_STAYS = 'You can no longer remove Hinge. You can still save the rest.';

test.each([
	['the next save keeps the rest', ['fuse'], ['Fuse', 'Wood screws'], [...target.partIds, FUSE]],
	['it stays when nothing else has changed', [], ['Wood screws'], target.partIds]
])('a part that turns hidden while a person removes it is named, and %s', (_, added, left, saved) =>
	run(
		Effect.gen(function* () {
			const { session, client, stored } = yield* opened(target, RECEPTION);
			yield* session.click(button('Remove Hinge'));
			yield* Effect.forEach(added, (name) => pick(session, name));
			yield* hideHinge(client, true, 1);
			yield* session.hold();
			yield* session.click(button('Save'));
			yield* session.progressed;
			expect(textsOf(session, alert)).toEqual([HINGE_STAYS]);
			expect(chips(session)).toEqual(left);
			yield* session.click(button('Save'));
			yield* session.progressed;
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toEqual(saved);
		})
	)
);

test('a part that a person may remove again comes back into the form, and its message goes', () =>
	run(
		Effect.gen(function* () {
			const { session, client, stored } = yield* opened(target, RECEPTION);
			yield* session.streamed;
			yield* session.click(button('Remove Hinge'));
			yield* hideHinge(client, true, 1);
			yield* save(session);
			expect(textsOf(session, alert)).toEqual([HINGE_STAYS]);
			yield* hideHinge(client, false, 2);
			yield* client.UpdateRepair({ id: target.id, revision: 1, changes: { title: 'Cold room' } });
			yield* Effect.repeat(session.streamed, {
				until: () => chips(session).includes('Hinge')
			});
			yield* session.expect(alert).toBeAbsent();
			yield* session.click(button('Remove Hinge'));
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(yield* stored).toEqual([partCalled('Wood screws')]);
		})
	));

test.each([
	['nothing else', [], ['Hinge', 'Wood screws'], [...target.partIds]],
	['another part', ['fuse'], ['Fuse', 'Hinge', 'Wood screws'], [...target.partIds, FUSE]]
])(
	'an open form shows a part that a person may see again without a change of the repair, and keeps what they typed: %s',
	(_, added, whole, saved) =>
		run(
			Effect.gen(function* () {
				const { session, client, stored } = yield* opened(target, RECEPTION);
				const title = HtmlLocator.label('Title');
				yield* session.type(title, 'Mine');
				yield* session.click(button('Remove Hinge'));
				yield* Effect.forEach(added, (name) => pick(session, name));
				yield* hideHinge(client, true, 1);
				yield* save(session);
				expect(textsOf(session, alert)).toEqual([HINGE_STAYS]);
				yield* session.wait('15 seconds');
				yield* session.answered;
				expect(textsOf(session, alert)).toEqual([HINGE_STAYS]);
				yield* hideHinge(client, false, 2);
				yield* session.wait('15 seconds');
				yield* session.answered;
				expect(chips(session)).toEqual(whole);
				yield* session.expect(alert).toBeAbsent();
				yield* session.expect(title).toHaveValue('Mine');
				yield* save(session);
				yield* session.expect(surface).toBeAbsent();
				expect(yield* stored).toEqual(saved);
			})
		)
);

test('an open form sends no request in a hidden tab, and none for a record without references', () =>
	run(
		Effect.gen(function* () {
			const { session, url } = yield* opened(target);
			const rounds = Effect.andThen(session.wait('15 seconds'), session.answered);
			yield* rounds;
			expect(session.commandIds('RepairDetails')).toHaveLength(2);
			yield* session.setVisible(false);
			yield* rounds;
			expect(session.commandIds('RepairDetails')).toHaveLength(2);
			const other = yield* visit(url, { person: '1', url: `/parts/${HINGE}/edit` });
			yield* other.answered;
			yield* other.wait('15 seconds');
			yield* other.answered;
			expect(other.commandIds('PartDetails')).toHaveLength(1);
		})
	));

const FORMER = {
	price: 12.345,
	madeIn: 'ZZ',
	shopPage: 'javascript:alert(1)//https://parts.example'
};
const withFormer = {
	...few,
	parts: set.parts.map((part) => (part.id === HINGE ? { ...part, ...FORMER } : part))
};
const label = (name: string) => HtmlLocator.label(`${name} (optional)`);
const country = HtmlLocator.role('combobox', { name: 'Made in (optional)' });
const valuesOf = (session: Session) => textsOf(session, Locator.tag('dd'));

test('values from before stay readable without a link, and stay when a person changes another field', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(withFormer);
			const session = yield* visit(url, { url: `/parts/${HINGE}` });
			yield* session.answered;
			expect(valuesOf(session)).toEqual(
				expect.arrayContaining(
					Object.values({
						...FORMER,
						price: '€12.345'
					})
				)
			);
			expect(textsOf(session, HtmlLocator.role('link')).join()).not.toContain('javascript');
			yield* session.follow('/parts');
			yield* session.answered;
			expect(session.rows().find((row) => row.startsWith('Hinge'))).toContain('€12.345');

			yield* session.follow(`/parts/${HINGE}/edit`);
			yield* session.answered;
			yield* session.type(HtmlLocator.label('Name'), 'Old hinge');
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			const found = yield* client.PartDetails({ id: HINGE });
			expect(found?.record).toMatchObject({ ...FORMER, name: 'Old hinge' });
		})
	));

test('the form and the server refuse an address that runs code', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/parts/${HINGE}/edit` });
			yield* session.answered;
			yield* session.type(label('Shop page'), 'javascript:alert(1)');
			yield* save(session);
			expect(textsOf(session, alert)).toEqual([
				'Enter an address that starts with https:// or http://.'
			]);
			const changes = [{ shopPage: 'javascript:alert(1)' }, { madeIn: 'ZZ' }, { price: 12.345 }];
			for (const change of changes) {
				const sent = client.UpdatePart({ id: HINGE, revision: 1, changes: change });
				expect((yield* Effect.exit(sent))._tag).toBe('Failure');
			}
			const found = yield* client.PartDetails({ id: HINGE });
			expect(found?.record).toMatchObject({ revision: 1, madeIn: 'DE', price: 4.9 });
		})
	));

test('a person makes a part with a price, a country and a page of the shop', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: '/parts/new' });
			yield* session.answered;
			yield* session.type(HtmlLocator.label('Name'), 'Latch');
			yield* session.type(label('Price'), '1,234');
			yield* session.click(button('Create part'));
			expect(textsOf(session, alert)).toEqual([
				'Enter an amount without a separator for thousands.'
			]);
			yield* session.type(label('Price'), '12.345');
			yield* session.click(button('Create part'));
			expect(textsOf(session, alert)).toEqual(['Enter at most 2 decimals.']);
			yield* session.type(label('Price'), '1.234,56 €');
			yield* session.expect(country).toHaveText('Choose a country');
			yield* session.click(country);
			yield* session.type(HtmlLocator.label('Search made in'), 'germany');
			yield* session.click(HtmlLocator.role('option', { name: 'Germany' }));
			yield* session.type(label('Shop page'), 'https://parts.example/latch');
			yield* session.click(button('Create part'));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			const { entries } = yield* client.PartPage({
				search: 'Latch',
				filters: {},
				sort: { by: 'name', descending: false },
				take: 25,
				after: null
			});
			expect(entries.map(({ record }) => record)).toMatchObject([
				{ price: 1234.56, madeIn: 'DE', shopPage: 'https://parts.example/latch' }
			]);
		})
	));

test('the reception finds no trace of a price, and its save keeps the price', () =>
	run(
		Effect.gen(function* () {
			const { url, client, traffic } = yield* startDemo(withFormer);
			const session = yield* visit(url, { person: RECEPTION, url: '/parts' });
			yield* session.answered;
			yield* session.expect(shown('Price')).toBeAbsent();
			yield* session.follow(`/parts/${HINGE}/edit`);
			yield* session.answered;
			yield* session.expect(label('Price')).toBeAbsent();
			yield* session.click(country);
			yield* session.type(HtmlLocator.label('Search made in'), 'swed');
			expect(offered(session)).toEqual(['Sweden']);
			yield* session.click(HtmlLocator.role('option', { name: 'Sweden' }));
			yield* save(session);
			yield* session.expect(surface).toBeAbsent();
			expect(traffic.map(({ answered }) => answered).join()).not.toContain('12.345');
			const found = yield* client.PartDetails({ id: HINGE });
			expect(found?.record).toMatchObject({ ...FORMER, madeIn: 'SE' });
		})
	));
