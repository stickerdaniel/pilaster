import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [repair, other] = set.repairs.filter(({ archived, internal }) => !archived && !internal) as [
	(typeof set.repairs)[number],
	(typeof set.repairs)[number]
];
const firmCalled = (wanted: string) => set.firms.find(({ name }) => name === wanted)?.id ?? '';
const [HEATING, LOCKS, PAINTERS] = ['Halden Heating', 'Keystone Locks', 'Harbour Painters'].map(
	firmCalled
) as [string, string, string];
const cityOf = (id: string) => set.firms.find((each) => each.id === id)?.city ?? '';
const DAY = '2027-01-04';
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	quotes: [{ repair: repair.id, firm: HEATING, price: 120, day: DAY }]
};
const PAGE = `/repairs/${repair.id}`;
const RECEPTION = '10';
const MENU = `Actions for Halden Heating, ${repair.title}`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const input = (label: string) => HtmlLocator.label(label);
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const link = (name: string) => HtmlLocator.role('link', { name });
const alert = HtmlLocator.role('alert');
const toast = Locator.attr('data-slot', 'toast');
const inPanel = (target: Target) => Locator.inside(surface, target);
const within = (list: string, target: Target) =>
	Locator.inside(HtmlLocator.role('region', { name: list }), target);
const firm = HtmlLocator.role('combobox', { name: 'Firm' });

const textsOf = (session: Session, target: Target) => session.root.all(target).map(Locator.textOf);
const rowsIn = (session: Session, list: string) =>
	textsOf(session, within(list, Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))));
const chips = (session: Session) =>
	textsOf(session, inPanel(Locator.attr('data-slot', 'combobox-chip')));
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const follow = (session: Session, target: Target) =>
	Effect.suspend(() => {
		const [node] = session.root.all(target);
		const href = node && 'attrs' in node ? String(node.attrs?.['href']) : '';
		return Effect.andThen(session.follow(href), session.answered);
	});
const pick = Effect.fn(function* (session: Session, name: string) {
	yield* session.focus(firm);
	yield* session.type(firm, name);
	yield* session.press('Enter');
});

const opened = Effect.fn(function* (url: string, person = '1', page = PAGE) {
	const session = yield* visit(url, { url: page, person });
	yield* session.answered;
	return session;
});
const adding = Effect.fn(function* (url: string) {
	const session = yield* opened(url);
	yield* press(session, within('Firms', button('Add firms')));
	return session;
});
const fill = Effect.fn(function* (session: Session) {
	yield* session.type(input('Price'), '95');
	yield* session.type(input('Day'), DAY);
});

test('a person adds two firms to a repair with one price, and both pages show them at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* adding(url);
			yield* session
				.expect(inPanel(HtmlLocator.role('heading')))
				.toHaveText(`Add firms to ${repair.title}`);
			yield* session.expect(inPanel(input('Repair'))).toBeAbsent();
			yield* pick(session, 'keystone');
			yield* session.expect(button('Add 1 firm')).toExist();
			yield* pick(session, 'harbour');
			yield* fill(session);
			yield* press(session, button('Add 2 firms'));

			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText(/^2 firms added/);
			expect(session.inputs('AddQuote')).toEqual([
				{
					repair: [repair.id],
					firm: [LOCKS, PAINTERS].toSorted(),
					price: 95,
					day: DAY,
					chosen: 'firm'
				}
			]);
			expect(rowsIn(session, 'Firms')).toHaveLength(3);
			yield* follow(session, within('Firms', link('Keystone Locks')));
			expect(session.history.current().url).toBe(`/firms/${LOCKS}`);
			expect(rowsIn(session, 'Repairs').some((row) => row.includes(repair.title))).toBe(true);
		})
	));

test('two firms of one name have their cities below it in the choice', () =>
	run(
		Effect.gen(function* () {
			const twins = set.firms.map((each) =>
				each.id === LOCKS || each.id === PAINTERS
					? { ...each, name: 'Twin Works', city: each.id === LOCKS ? 'Aarhus' : 'Bergen' }
					: each
			);
			const { url } = yield* startDemo({ ...few, firms: twins });
			const session = yield* adding(url);
			yield* session.focus(firm);
			yield* session.type(firm, 'twin');
			expect(
				textsOf(session, HtmlLocator.role('option', { name: /^Twin Works/ })).toSorted()
			).toEqual(['Twin WorksAarhus', 'Twin WorksBergen']);
			yield* session.press('Enter');
			expect(chips(session)).toEqual(['Twin Works']);
		})
	));

test('a missing firm is created on the way, and the panel links it with the rest', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* adding(url);
			const dialog = (name: string) => HtmlLocator.role('dialog', { name });
			const inForm = (target: Target) => Locator.inside(dialog('New firm'), target);
			yield* pick(session, 'keystone');
			yield* fill(session);
			yield* session.type(firm, 'Northern Lights');
			yield* session.wait('300 millis');
			yield* session.answered;
			yield* press(session, HtmlLocator.role('option', { name: 'New firm “Northern Lights”' }));
			yield* session.expect(inForm(input('Name'))).toHaveValue('Northern Lights');
			yield* session.type(inForm(input('City')), 'Aarhus');
			yield* press(session, inForm(button('Create firm')));

			yield* session.expect(dialog('New firm')).toBeAbsent();
			yield* session.expect(input('Price')).toHaveValue('95');
			const [made] = session.inputs('CreateFirm') as [{ readonly id: string }];
			yield* press(session, button('Add 2 firms'));
			expect(textsOf(session, toast).some((text) => text.startsWith('2 firms added'))).toBe(true);
			expect(session.inputs('AddQuote')).toMatchObject([
				{ repair: [repair.id], firm: [LOCKS, made.id].toSorted(), price: 95, chosen: 'firm' }
			]);
			expect(rowsIn(session, 'Firms')).toHaveLength(3);
		})
	));

test('a firm that is linked stands in the choice with a mark, and nobody can choose it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* adding(url);
			yield* session.click(firm);
			const linked = HtmlLocator.role('option', { name: /^Halden Heating/ });
			yield* session.expect(linked).toHaveText(`Halden Heating${cityOf(HEATING)}Linked already`);
			yield* session.expect(linked).toHaveAttribute('aria-disabled', 'true');
		})
	));

test('a firm that somebody else links meanwhile is refused at its field, and the panel keeps the rest', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* adding(url);
			yield* pick(session, 'keystone');
			yield* pick(session, 'harbour');
			yield* fill(session);
			yield* client.AddQuote({ repair: [repair.id], firm: [LOCKS], price: 80, day: DAY });
			yield* press(session, button('Add 2 firms'));
			expect(textsOf(session, inPanel(alert))).toEqual([
				'Keystone Locks is linked already. Choose another one.'
			]);
			expect(chips(session)).toEqual(['Harbour Painters', 'Keystone Locks']);
			yield* session.expect(input('Price')).toHaveValue('95');
			yield* session.click(button('Remove Keystone Locks'));
			yield* press(session, button('Add 1 firm'));
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText(/^Harbour Painters added/);
			expect(rowsIn(session, 'Firms')).toHaveLength(3);
		})
	));

test('a person changes the price of one firm, and removes it from the repair', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url);
			const menu = within('Firms', button(MENU));
			yield* session.click(menu);
			expect(textsOf(session, HtmlLocator.role('menuitem'))).toEqual([
				'Edit quote',
				'Remove quote'
			]);
			yield* press(session, item('Edit quote'));
			yield* session.type(inPanel(input('Price')), '140');
			yield* press(session, button('Save'));
			expect(rowsIn(session, 'Firms').join()).toContain('140');

			yield* session.click(menu);
			yield* press(session, item('Remove quote'));
			yield* session
				.expect(surface)
				.toHaveText(
					new RegExp(`${repair.title} and Halden Heating will no longer be linked. Both will stay.`)
				);
			yield* press(session, inPanel(button('Remove quote')));
			expect(rowsIn(session, 'Firms')).toEqual(['No firms.']);
		})
	));

test('two people who change the price of one firm read both prices, and the second one chooses', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const [first, second] = yield* Effect.forEach(['4', '1'], (person) => opened(url, person));
			if (!first || !second) return expect.unreachable();
			for (const [session, price] of [
				[first, '300'],
				[second, '400']
			] as const) {
				yield* session.click(within('Firms', button(MENU)));
				yield* press(session, item('Edit quote'));
				yield* session.type(inPanel(input('Price')), price);
			}
			yield* press(first, button('Save'));
			yield* press(second, button('Save'));
			const by = set.persons.find(({ id }) => id === '4')?.name;
			expect(textsOf(second, inPanel(alert))).toEqual([
				`${by} changed it to €300.00 while you typed.`
			]);
			yield* second.click(button('Keep €400.00 for price'));
			expect(textsOf(second, inPanel(alert))).toEqual([]);
			yield* press(second, button('Save'));
			yield* second.expect(surface).toBeAbsent();
			expect(rowsIn(second, 'Firms').join()).toContain('400');
		})
	));

test('a person without the right to link reads the firms and finds no way to add one', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, RECEPTION);
			expect(rowsIn(session, 'Firms')).toHaveLength(1);
			yield* session.expect(within('Firms', button('Add firms'))).toBeAbsent();
		})
	));

test('a person who sees no internal repair finds no quote for it on the page of the firm', () =>
	run(
		Effect.gen(function* () {
			const secret = set.repairs.find(({ internal, archived }) => internal && !archived);
			const quotes = [secret, other].map((each) => ({
				repair: each?.id ?? '',
				firm: PAINTERS,
				price: 50,
				day: DAY
			}));
			const { url } = yield* startDemo({ ...few, quotes });
			for (const [person, count] of [
				['1', 2],
				[RECEPTION, 1]
			] as const) {
				const session = yield* opened(url, person, `/firms/${PAINTERS}`);
				expect(rowsIn(session, 'Repairs')).toHaveLength(count);
			}
		})
	));

test('the page of an archived repair has no way to add a firm', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			yield* client.ArchiveRepair({ id: repair.id });
			const session = yield* opened(url);
			expect(rowsIn(session, 'Firms')).toHaveLength(1);
			yield* session.expect(within('Firms', button('Add firms'))).toBeAbsent();
		})
	));

test('a person reads that the repair takes no new links once somebody archived it', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* adding(url);
			yield* pick(session, 'keystone');
			yield* fill(session);
			yield* client.ArchiveRepair({ id: repair.id });
			yield* press(session, button('Add 1 firm'));
			const [told] = textsOf(session, inPanel(alert));
			expect(told).toContain(`${repair.title} can take no new links.`);
			expect(told).not.toContain('Choose another one');
			expect(chips(session)).toEqual(['Keystone Locks']);
		})
	));

test('a refused pair is named by both records when the form has several on both sides', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '1', '/quotes/new');
			const repairs = HtmlLocator.role('combobox', { name: 'Repair' });
			for (const { title } of [repair, other]) {
				yield* session.focus(repairs);
				yield* session.type(repairs, title);
				yield* session.wait('300 millis');
				yield* session.answered;
				yield* session.press('Enter');
			}
			yield* pick(session, 'halden');
			yield* pick(session, 'keystone');
			yield* fill(session);
			yield* press(session, button('Add 4 quotes'));
			expect(textsOf(session, alert)).toContain(
				`Halden Heating is linked with ${repair.title} already.`
			);
		})
	));
