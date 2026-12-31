import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { openTrade } from './testing/suppliers.ts';

type Trade = Effect.Success<typeof openTrade>;
type Session = Effect.Success<ReturnType<Trade['open']>>;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const NEW_TAB = ' (opens in a new tab)';
const UNSEEN = 'Records that you cannot see may name this supplier too.';
const box = Locator.attr('data-slot', 'hanging');
const linksIn = ({ root }: Session) =>
	root.all(Locator.inside(box, Locator.tag('a'))).map(Locator.textOf);
const saidIn = (session: Session) =>
	session.root.all(Locator.inside(box, Locator.tag('p'))).map(Locator.textOf);
const asks = (session: Session) => session.expect(Locator.inside(surface, box)).toExist();
const firstLinkIn = ({ root }: Session) => {
	const [node] = root.all(Locator.inside(box, Locator.tag('a')));
	return node && 'attrs' in node ? node.attrs : undefined;
};
const askedAbout = ({ heard }: Trade) => heard.map(({ resource }) => resource);

const press = (session: Session, name: string) =>
	Effect.andThen(session.click(button(name)), session.answered);
const choose = (session: Session, count: number, title = 'Archive') =>
	Effect.gen(function* () {
		yield* press(session, `Actions for ${count} selected suppliers`);
		yield* session.click(HtmlLocator.role('menuitem', { name: `${title} ${count} suppliers` }));
		yield* session.answered;
	});
const tick = (session: Session, name: string) =>
	session.click(HtmlLocator.role('checkbox', { name }));
const confirm = (session: Session, name: string) =>
	Effect.gen(function* () {
		yield* session.wait('1 second');
		yield* press(session, name);
	});

const kept = <C, E, F>(
	write: Effect.Effect<{ readonly commits: C }, E>,
	read: (options: { readonly atLeast: C }) => Effect.Effect<unknown, F>
) => Effect.flatMap(write, ({ commits }) => read({ atLeast: commits }));
const supply = Effect.fn(function* ({ client }: Trade, names: readonly string[]) {
	yield* Effect.forEach(names, (name) => {
		const id = name.toLowerCase();
		return kept(client.CreateSupplier({ id, name }), (options) =>
			client.SupplierDetails({ id }, options)
		);
	});
});
const product = {
	name: 'Mug',
	supplierId: 'acme' as string | null,
	backupId: null as string | null,
	state: 'ended' as 'stocked' | 'ordered' | 'ended',
	secret: false,
	variants: [] as ReadonlyArray<{ id: string; name: string; makerId: string }>
};
const produce = Effect.fn(function* (
	{ client }: Trade,
	count: number,
	of: (index: number) => Partial<typeof product> = () => ({})
) {
	const ids = Array.from({ length: count }, (_, index) => `product-${index}`);
	yield* Effect.forEach(ids, (id, index) =>
		kept(client.CreateProduct({ ...product, id, ...of(index) }), (options) =>
			client.ProductDetails({ id }, options)
		)
	);
});

test('the question before a supplier is archived has the number of its products, and its link lists them', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme', 'Brio']);
			yield* produce(trade, 33, (index) => ({
				supplierId: index < 31 ? 'acme' : 'brio',
				state: index < 14 ? 'stocked' : 'ended'
			}));
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			expect(linksIn(session)).toEqual([
				`31 products name this supplier, 14 of them open${NEW_TAB}`,
				`No product names it as its backup supplier${NEW_TAB}`,
				`No bundle names it${NEW_TAB}`
			]);
			expect(saidIn(session)).toEqual([]);
			const link = firstLinkIn(session);
			expect(link?.['target']).toBe('_blank');
			yield* confirm(session, 'Archive supplier');
			yield* session.expect(Locator.text('Acme archived')).toExist();

			const list = yield* trade.open(`${link?.['href']}&page_size=50`);
			expect(list.rows()).toHaveLength(31);
		})
	));

test('a supplier that nothing names is archived by one click, and the message has Undo', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme', 'Brio']);
			yield* produce(trade, 2, () => ({ supplierId: 'brio' }));
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Acme archived')).toExist();
			yield* press(session, 'Undo');
			yield* session.expect(Locator.text('Acme is restored')).toExist();
		})
	));

test('archived products count before a deletion, and not before an archive', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme']);
			yield* produce(trade, 3);
			const id = 'product-0';
			yield* kept(trade.client.ArchiveProduct({ id }), (options) =>
				trade.client.ProductDetails({ id }, options)
			);
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			expect(linksIn(session)[0]).toBe(
				`2 products name this supplier, none of them open${NEW_TAB}`
			);
			yield* confirm(session, 'Archive supplier');
			yield* press(session, 'Delete');
			expect(linksIn(session)[0]).toBe(
				`3 products name this supplier, none of them open${NEW_TAB}`
			);
			yield* session.expect(surface).toHaveText(/Goes\s*Its values, its name and its history/);
			yield* session
				.expect(surface)
				.toHaveText(/Stays\s*Records that name it will show "Deleted"\./);
			const list = yield* trade.open(String(firstLinkIn(session)?.['href']));
			expect(list.rows()).toHaveLength(3);
		})
	));

test('products that are archived themselves are none of the open ones before a deletion', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme']);
			yield* produce(trade, 3, () => ({ state: 'stocked' }));
			yield* Effect.forEach(['product-0', 'product-1'], (id) =>
				kept(trade.client.ArchiveProduct({ id }), (options) =>
					trade.client.ProductDetails({ id }, options)
				)
			);
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			yield* confirm(session, 'Archive supplier');
			yield* press(session, 'Delete');
			expect(linksIn(session)[0]).toBe(`3 products name this supplier, 1 of them open${NEW_TAB}`);
		})
	));

const hire = Effect.fn(function* ({ client }: Trade, names: readonly string[]) {
	yield* Effect.forEach(names, (name) => {
		const id = name.toLowerCase();
		return kept(client.CreateClerk({ id, name }), (options) =>
			client.ClerkDetails({ id }, options)
		);
	});
});
const report = Effect.fn(function* (
	{ client }: Trade,
	count: number,
	of: (index: number) => { readonly reporterId: string; readonly resolverId: string | null }
) {
	const ids = Array.from({ length: count }, (_, index) => `ticket-${index}`);
	yield* Effect.forEach(ids, (id, index) =>
		kept(client.CreateTicket({ id, name: id, ...of(index) }), (options) =>
			client.TicketDetails({ id }, options)
		)
	);
});
const questionIn = ({ root }: Session) => root.all(surface).map(Locator.textOf).join(' ');

test('a line has no open ones when the field that names the record says what is open', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* hire(trade, ['Ada', 'Ben']);
			yield* report(trade, 6, (index) => ({
				reporterId: index < 3 ? 'ada' : 'ben',
				resolverId: index < 2 ? 'ada' : null
			}));
			const session = yield* trade.open('/clerks/ada');
			yield* press(session, 'Archive');
			expect(linksIn(session)).toEqual([
				`3 tickets name this clerk as their reporter, 1 of them open${NEW_TAB}`,
				`2 tickets name it as their resolver${NEW_TAB}`
			]);
		})
	));

test('an action with ask: false runs on the click for a record that others name', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* hire(trade, ['Ada']);
			yield* report(trade, 1, () => ({ reporterId: 'ada', resolverId: null }));
			const session = yield* trade.open('/clerks/ada');
			yield* press(session, 'Retire');
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Ada is retired')).toExist();
			expect(askedAbout(trade)).not.toContain('Tickets');
		})
	));

test('a form with an input starts at the input, and a question without one at the way out', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* hire(trade, ['Ada']);
			yield* report(trade, 1, () => ({ reporterId: 'ada', resolverId: null }));
			const first = Locator.inside(surface, Locator.attr('autofocus', ''));
			const session = yield* trade.open('/clerks/ada');
			yield* press(session, 'Dismiss');
			expect(linksIn(session)[0]).toBe(
				`1 ticket names this clerk as its reporter, and it is open${NEW_TAB}`
			);
			yield* session.expect(Locator.and(first, HtmlLocator.role('textbox'))).toExist();
			expect(session.root.all(first)).toHaveLength(1);
			yield* press(session, 'Cancel');
			yield* press(session, 'Archive');
			yield* session.expect(Locator.and(first, button('Keep clerk'))).toExist();
			expect(session.root.all(first)).toHaveLength(1);
		})
	));

test('only a deletion says that nobody will be able to restore the ticked ones', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			const FOR_GOOD = 'Nobody will be able to restore them.';
			yield* hire(trade, ['Ada', 'Ben']);
			const clerks = yield* trade.open('/clerks');
			yield* tick(clerks, 'Select Ada');
			yield* tick(clerks, 'Select Ben');
			yield* press(clerks, 'Actions for 2 selected clerks');
			yield* clerks.click(HtmlLocator.role('menuitem', { name: 'Dismiss 2 clerks' }));
			yield* clerks.answered;
			yield* asks(clerks);
			expect(questionIn(clerks)).not.toContain(FOR_GOOD);

			yield* supply(trade, ['Acme', 'Brio']);
			yield* Effect.forEach(['acme', 'brio'], (id) =>
				kept(trade.client.ArchiveSupplier({ id }), (options) =>
					trade.client.SupplierDetails({ id }, options)
				)
			);
			const suppliers = yield* trade.open('/suppliers?archived=true');
			yield* tick(suppliers, 'Select Acme');
			yield* tick(suppliers, 'Select Brio');
			yield* choose(suppliers, 2, 'Delete');
			expect(questionIn(suppliers)).toContain(FOR_GOOD);
		})
	));

test('a person who may not list products reads the same question, with and without a product', () =>
	run(
		Effect.gen(function* () {
			const questionWith = Effect.fn(function* (count: number) {
				const trade = yield* openTrade;
				yield* supply(trade, ['Acme']);
				yield* produce(trade, count);
				const session = yield* trade.open('/suppliers/acme', 'member');
				yield* press(session, 'Archive');
				expect(askedAbout(trade)).not.toContain('Products');
				expect(saidIn(session)).toEqual([UNSEEN]);
				return session.root.all(surface).map(Locator.textOf);
			});
			expect(yield* questionWith(3)).toEqual(yield* questionWith(0));
		})
	));

test.each([
	['some of them', 3, `28 products name this supplier${NEW_TAB}`],
	['none of them', 0, `31 products name this supplier${NEW_TAB}`]
])(
	'a person from whom products may be hidden reads that there may be more, with %s hidden',
	(_, hidden, line) =>
		run(
			Effect.gen(function* () {
				const trade = yield* openTrade;
				yield* supply(trade, ['Acme']);
				yield* produce(trade, 31, (index) => ({ secret: index < hidden, state: 'stocked' }));
				const session = yield* trade.open('/suppliers/acme', 'reception');
				yield* press(session, 'Archive');
				expect(linksIn(session)[0]).toBe(line);
				expect(saidIn(session)).toEqual([UNSEEN]);
				expect(JSON.stringify(trade.heard)).not.toContain('stocked');
			})
		)
);

test.each([0, 2])(
	'a person from whom the field may be hidden reads no number, with %i products',
	(count) =>
		run(
			Effect.gen(function* () {
				const trade = yield* openTrade;
				yield* supply(trade, ['Acme']);
				yield* produce(trade, count);
				const session = yield* trade.open('/suppliers/acme', 'caretaker');
				yield* press(session, 'Archive');
				expect(linksIn(session)[0]).toBe(
					`No product names this supplier as its backup supplier${NEW_TAB}`
				);
				expect(saidIn(session)).toEqual([UNSEEN]);
				expect(JSON.stringify(trade.heard)).not.toContain('supplierId"');
			})
		)
);

test('the question stands without its numbers after a moment, and says after a second that they are unknown', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme']);
			yield* produce(trade, 2);
			const session = yield* trade.open('/suppliers/acme');
			trade.answers.closeUnsafe();
			yield* session.click(button('Archive'));
			yield* session.expect(surface).toBeAbsent();
			yield* session.wait('250 millis');
			yield* asks(session);
			const submit = button('Archive supplier');
			yield* session.expect(submit).toHaveAttribute('aria-disabled', 'true');
			expect(linksIn(session)[2]).toBe(` bundles name it${NEW_TAB}`);
			yield* session.wait('300 millis');
			yield* session.wait('300 millis');
			yield* session.expect(submit).toHaveAttribute('aria-disabled', 'true');
			yield* session.wait('300 millis');
			expect(linksIn(session)).toEqual([
				`The number of products is unknown right now.${NEW_TAB}`,
				`The number of products that name it as their backup supplier is unknown right now.${NEW_TAB}`,
				`The number of bundles is unknown right now.${NEW_TAB}`
			]);
			trade.answers.openUnsafe();
			yield* press(session, 'Archive supplier');
			yield* session.expect(Locator.text('Acme archived')).toExist();
		})
	));

test('a second press right after the question opens archives nothing', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme']);
			yield* produce(trade, 1);
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			yield* session.expect(button('Archive supplier')).toHaveAttribute('aria-disabled', 'true');
			yield* session.click(button('Archive supplier'));
			yield* session.play.expectIgnored();
			yield* session.wait('1 second');
			const isOff = Locator.attr('aria-disabled', 'true');
			yield* session.expect(Locator.and(button('Archive supplier'), Locator.not(isOff))).toExist();
		})
	));

test('one question has the sums for two ticked suppliers, and a bundle of both counts once', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme', 'Brio', 'Cora']);
			yield* produce(trade, 5, (index) => ({
				supplierId: ['acme', 'brio', 'cora'][index % 3],
				backupId: index === 0 ? 'brio' : null,
				state: 'ordered'
			}));
			const both = { id: 'b', name: 'Both', supplierIds: ['acme', 'brio'] };
			yield* kept(trade.client.CreateBundle(both), (options) =>
				trade.client.BundleDetails({ id: 'b' }, options)
			);
			const session = yield* trade.open('/suppliers');
			yield* tick(session, 'Select Acme');
			yield* tick(session, 'Select Brio');
			yield* choose(session, 2);
			expect(linksIn(session)).toEqual([
				`4 products name them, 4 of them open${NEW_TAB}`,
				`1 product names one as its backup supplier, and it is open${NEW_TAB}`,
				`1 bundle names them${NEW_TAB}`
			]);
			expect(trade.heard.filter(({ resource }) => resource === 'Bundles')).toHaveLength(1);
		})
	));

test('a part, a count that the server cannot take and a resource by hand each have their line', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			const { client, shipments } = trade;
			const acme = { id: 'acme', name: 'Acme' };
			const { id } = acme;
			const none = { id: 'empty', name: 'Empty' };
			yield* kept(client.CreateMaker(acme), (options) => client.MakerDetails({ id }, options));
			yield* kept(client.CreateDepot(acme), (options) => client.DepotDetails({ id }, options));
			yield* kept(client.CreateDepot(none), (options) =>
				client.DepotDetails({ id: none.id }, options)
			);
			yield* kept(client.CreateCarrier(acme), (options) => client.CarrierDetails({ id }, options));
			shipments.push({ id: 's', name: 'First', depotId: 'acme', carrierId: 'acme', late: true });

			const maker = yield* trade.open('/makers/acme');
			yield* press(maker, 'Archive');
			expect(saidIn(maker)).toEqual(['Products may name this maker in their variants.']);

			const carrier = yield* trade.open('/carriers/acme');
			yield* press(carrier, 'Archive');
			expect(saidIn(carrier)).toEqual([
				'Records that the panel cannot count may name this carrier too.'
			]);
			expect(trade.heard).toEqual([]);

			const depot = yield* trade.open('/depots/acme');
			yield* press(depot, 'Archive');
			expect(linksIn(depot)).toEqual([`1 shipment names this depot${NEW_TAB}`]);
			expect(saidIn(depot)).toEqual([]);

			const empty = yield* trade.open('/depots/empty');
			yield* press(empty, 'Archive');
			yield* empty.expect(Locator.text('Empty archived')).toExist();
		})
	));

test('a resource by hand that says nothing about its rows lets each person read that there may be more', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			const { client } = trade;
			yield* kept(client.CreateHarbour({ id: 'kiel', name: 'Kiel' }), (options) =>
				client.HarbourDetails({ id: 'kiel' }, options)
			);
			const session = yield* trade.open('/harbours/kiel');
			yield* press(session, 'Archive');
			expect(linksIn(session)).toEqual([`No crossing names this harbour${NEW_TAB}`]);
			expect(saidIn(session)).toEqual(['Records that you cannot see may name this harbour too.']);
		})
	));

const many = Array.from({ length: 46 }, (_, index) => `S${String(index).padStart(2, '0')}`);

test('46 ticked suppliers have one question with the sum, and everything has one without a number', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, many);
			yield* produce(trade, 50, (index) => ({
				supplierId: many[index]?.toLowerCase() ?? null,
				state: 'ordered'
			}));
			const session = yield* trade.open('/suppliers?page_size=50');
			yield* tick(session, 'Select S00');
			yield* session.clickWithShift(HtmlLocator.role('checkbox', { name: 'Select S45' }));
			yield* session.answered;
			trade.heard.length = 0;
			yield* choose(session, 46);
			expect(linksIn(session)[0]).toBe(`46 products name them, 46 of them open${NEW_TAB}`);
			yield* session.expect(button('Keep 46 suppliers')).toExist();
			expect(askedAbout(trade).filter((name) => name === 'Bundles')).toHaveLength(1);
			expect(trade.heard).toHaveLength(5);

			const small = yield* trade.open('/suppliers');
			yield* tick(small, 'Select all rows');
			yield* small.answered;
			for (const count of [46, 45]) {
				trade.heard.length = 0;
				yield* choose(small, count);
				expect(linksIn(small)).toEqual([]);
				expect(saidIn(small)).toEqual(['Other records may name some of them.']);
				expect(trade.heard).toEqual([]);
				yield* press(small, `Keep ${count} suppliers`);
				yield* tick(small, 'Select S03');
				yield* small.answered;
			}
		})
	));

test('a question about everything but one record speaks of many before the server has counted them', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme', 'Brio', 'Core']);
			yield* Effect.forEach(['acme', 'brio', 'core'], (id) =>
				kept(trade.client.ArchiveSupplier({ id }), (options) =>
					trade.client.SupplierDetails({ id }, options)
				)
			);
			const session = yield* trade.open('/suppliers?archived=true');
			yield* tick(session, 'Select all rows');
			trade.answers.closeUnsafe();
			yield* tick(session, 'Select Acme');
			yield* session.progressed;
			yield* session.click(button('Actions for 2 selected suppliers'));
			yield* session.click(HtmlLocator.role('menuitem', { name: 'Delete 2 suppliers' }));
			yield* session.progressed;
			yield* session.expect(Locator.inside(surface, Locator.text('All suppliers but 1'))).toExist();
			yield* session
				.expect(
					Locator.inside(surface, Locator.text('Their values, their names and their histories'))
				)
				.toExist();
			yield* session.expect(button('Keep suppliers')).toExist();
			trade.answers.openUnsafe();
			yield* session.answered;
		})
	));

test('the browser keeps nothing of what the question says', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* supply(trade, ['Acme']);
			yield* produce(trade, 3);
			const session = yield* trade.open('/suppliers/acme');
			yield* press(session, 'Archive');
			expect(linksIn(session)[0]).toContain('3 products');
			yield* session.wait('5 seconds');
			const kept = yield* Effect.forEach(yield* trade.store.keys, (key) =>
				Effect.map(trade.store.get(key), (value) => `${key} ${value}`)
			);
			expect(kept.join(' ')).not.toMatch(/supplierId/);
		})
	));

const ZONES = ['North', 'South', 'West'];
const send = Effect.fn(function* ({ client }: Trade, couriers: readonly string[]) {
	yield* Effect.forEach(couriers, (name) => {
		const id = name.toLowerCase();
		return kept(client.CreateCourier({ id, name }), (options) =>
			client.CourierDetails({ id }, options)
		);
	});
	yield* Effect.forEach(ZONES, (name) => {
		const id = name.toLowerCase();
		return kept(client.CreateZone({ id, name, secret: id === 'west' }), (options) =>
			client.ZoneDetails({ id }, options)
		);
	});
});
const tour = (
	{ client }: Trade,
	courier: string,
	zone: readonly string[],
	state: 'running' | 'ended' = 'running'
) =>
	kept(client.AddTour({ courier: [courier], zone, state }), (options) =>
		client.TourDetails({ id: `${courier}:${zone[0]}` }, options)
	);
const UNSEEN_LINK = 'Records that you cannot see may name this courier too.';

test('the question before an archive counts the other side of the links, and its line lists them', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada', 'Ben']);
			yield* tour(trade, 'ada', ['north', 'south']);
			yield* tour(trade, 'ada', ['west'], 'ended');
			yield* tour(trade, 'ben', ['north']);
			const session = yield* trade.open('/couriers/ada');
			yield* press(session, 'Archive');
			expect(linksIn(session)).toEqual([
				`3 zones are linked with this courier, 2 of these links open${NEW_TAB}`
			]);
			expect(saidIn(session)).toEqual([]);
			const list = yield* trade.open(String(firstLinkIn(session)?.['href']));
			expect(list.rows()).toHaveLength(3);

			const other = yield* trade.open('/couriers/ben');
			yield* press(other, 'Archive');
			expect(linksIn(other)).toEqual([
				`1 zone is linked with this courier, and this link is open${NEW_TAB}`
			]);
		})
	));

test('a courier without a link is archived by one click', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada']);
			const session = yield* trade.open('/couriers/ada');
			yield* press(session, 'Archive');
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.text('Ada archived')).toExist();
		})
	));

test('a link of two zones has a line for each side, with the name of the other side', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			const { client } = trade;
			yield* send(trade, ['Ada']);
			yield* tour(trade, 'ada', ['north']);
			yield* kept(client.AddBorder({ zone: ['north'], neighbour: ['south', 'west'] }), (options) =>
				client.BorderDetails({ id: 'north:south' }, options)
			);
			const session = yield* trade.open('/zones/north');
			yield* press(session, 'Archive');
			expect(linksIn(session)).toEqual([
				`1 courier is linked with this zone, and this link is open${NEW_TAB}`,
				`2 neighbours are linked with it${NEW_TAB}`,
				`No zone is linked with it${NEW_TAB}`
			]);
		})
	));

test('the question for two ticked couriers counts their links', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada', 'Ben', 'Cem', 'Dan']);
			yield* tour(trade, 'ada', ['north', 'south']);
			yield* tour(trade, 'ben', ['north']);
			const questionFor = Effect.fn(function* (first: string, second: string) {
				const session = yield* trade.open('/couriers');
				yield* tick(session, `Select ${first}`);
				yield* tick(session, `Select ${second}`);
				yield* press(session, 'Actions for 2 selected couriers');
				yield* session.click(HtmlLocator.role('menuitem', { name: 'Archive 2 couriers' }));
				yield* session.answered;
				return linksIn(session);
			});
			expect(yield* questionFor('Ada', 'Ben')).toEqual([
				`3 tours link them with zones, 3 of these links open${NEW_TAB}`
			]);
			expect(yield* questionFor('Ben', 'Cem')).toEqual([
				`1 tour links one of them with a zone, and this link is open${NEW_TAB}`
			]);
			expect(yield* questionFor('Cem', 'Dan')).toEqual([
				`No tour links them with a zone${NEW_TAB}`
			]);
		})
	));

test('the question before a deletion says that the links will go too, and the deletion takes them', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada', 'Ben', 'Cem']);
			yield* tour(trade, 'ada', ['north', 'south'], 'ended');
			yield* tour(trade, 'ben', ['north']);
			const questionFor = Effect.fn(function* (name: string) {
				const id = name.toLowerCase();
				yield* kept(trade.client.ArchiveCourier({ id }), (options) =>
					trade.client.CourierDetails({ id }, options)
				);
				const session = yield* trade.open(`/couriers/${id}`);
				yield* press(session, 'Delete');
				return session;
			});
			const session = yield* questionFor('Ada');
			expect(linksIn(session)).toEqual([
				`2 zones are linked with this courier, none of these links open. These links will be deleted too.${NEW_TAB}`
			]);
			expect(linksIn(yield* questionFor('Ben'))).toEqual([
				`1 zone is linked with this courier, and this link is open. This link will be deleted too.${NEW_TAB}`
			]);
			expect(linksIn(yield* questionFor('Cem'))).toEqual([
				`No zone is linked with this courier${NEW_TAB}`
			]);
			yield* confirm(session, 'Delete courier');
			yield* session.expect(surface).toBeAbsent();
			yield* Effect.repeat(trade.client.TourCount({ search: '', filters: {} }), {
				until: (count) => count === 1,
				schedule: Schedule.spaced('5 millis')
			});
			const list = yield* trade.open('/tours');
			expect(list.rows()).toHaveLength(1);
		})
	));

test('the question before a link is removed is its own, without a word about a name or a history', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada']);
			yield* tour(trade, 'ada', ['north']);
			const session = yield* trade.open('/tours/ada:north');
			yield* press(session, 'Remove tour');
			yield* session.expect(surface).toExist();
			expect(questionIn(session)).not.toMatch(/Goes|Stays|history/);
		})
	));

test.each([
	['sees no secret zone', 'reception'],
	['may open no zone', 'member']
] as const)(
	'a person who %s reads the same question, with and without a link to a secret zone',
	(_, role) =>
		run(
			Effect.gen(function* () {
				const questionWith = Effect.fn(function* (isLinked: boolean) {
					const trade = yield* openTrade;
					yield* send(trade, ['Ada']);
					if (isLinked) yield* tour(trade, 'ada', ['west']);
					const session = yield* trade.open('/couriers/ada', role);
					yield* press(session, 'Archive');
					expect(linksIn(session)).toEqual([`No zone is linked with this courier${NEW_TAB}`]);
					expect(saidIn(session)).toEqual([UNSEEN_LINK]);
					return questionIn(session);
				});
				expect(yield* questionWith(true)).toEqual(yield* questionWith(false));
			})
		)
);

test('links without an answer after a second have a line without a number', () =>
	run(
		Effect.gen(function* () {
			const trade = yield* openTrade;
			yield* send(trade, ['Ada']);
			yield* tour(trade, 'ada', ['north']);
			yield* kept(trade.client.ArchiveCourier({ id: 'ada' }), (options) =>
				trade.client.CourierDetails({ id: 'ada' }, options)
			);
			const session = yield* trade.open('/couriers/ada');
			trade.answers.closeUnsafe();
			yield* session.click(button('Delete'));
			yield* session.wait('250 millis');
			yield* asks(session);
			expect(linksIn(session)).toEqual([
				` zones are linked with this courier,  of these links open. These links will be deleted too.${NEW_TAB}`
			]);
			yield* session.wait('1 second');
			expect(linksIn(session)).toEqual([
				`The number of zones that are linked with this courier is unknown right now. These links will be deleted too.${NEW_TAB}`
			]);
			trade.answers.openUnsafe();
		})
	));
