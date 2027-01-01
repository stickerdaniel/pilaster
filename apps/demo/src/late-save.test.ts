import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { linesSaved, savedFiles } from './testing/saved.ts';
import { openTrade } from './testing/suppliers.ts';

type Trade = Effect.Success<typeof openTrade>;
type Session = Effect.Success<ReturnType<Trade['open']>>;

const LATE = 90_000;
const saved = savedFiles();
const linesOf = linesSaved(saved);
const BEHIND = Locator.text('Saved. The list is not up to date yet.');

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const textsIn = ({ root }: Session, where: Locator.Locator) =>
	root.all(where).map((node) => Locator.textOf(node).replace(/\s+/g, ' ').trim());
const option = HtmlLocator.role('option');
const hanging = Locator.inside(surface, Locator.attr('data-slot', 'hanging'));
const passes = (session: Session, isDone: () => boolean) =>
	Effect.repeat(Effect.andThen(Effect.sleep('100 millis'), session.settled), {
		until: isDone,
		times: 400
	}).pipe(Effect.andThen(Effect.sync(() => expect(isDone()).toBe(true))));
const visits = Effect.fn(function* (session: Session, url: string) {
	yield* session.follow(url);
	yield* session.answered;
});
const picks = Effect.fn(function* (session: Session, field: RegExp, name: string) {
	yield* session.click(HtmlLocator.role('combobox', { name: field }));
	yield* session.answered;
	yield* session.click(HtmlLocator.role('option', { name }));
	yield* session.answered;
});

const product = {
	name: 'Mug',
	supplierId: 'acme',
	backupId: null,
	state: 'ordered',
	secret: false,
	variants: []
} as const;
const openWithMug = Effect.fn(function* (url: string) {
	const trade = yield* openTrade;
	const { client } = trade;
	const supplier = yield* client.CreateSupplier({ id: 'acme', name: 'Acme' });
	const maker = yield* client.CreateMaker({ id: 'dora', name: 'Dora' });
	const mug = yield* client.CreateProduct({ ...product, id: 'mug' });
	yield* client.SupplierDetails({ id: 'acme' }, { atLeast: supplier.commits });
	yield* client.MakerDetails({ id: 'dora' }, { atLeast: maker.commits });
	yield* client.ProductDetails({ id: 'mug' }, { atLeast: mug.commits });
	return { ...trade, session: yield* trade.open(url, 'office', true) };
});
const isBehind = (session: Session) => () => session.root.all(BEHIND).length > 0;

const openWithLateProduct = Effect.gen(function* () {
	const trade = yield* openWithMug('/products');
	const { session, rows } = trade;
	yield* visits(session, '/products/new');
	yield* session.type(HtmlLocator.label('Name (optional)'), 'Mug with a lid');
	yield* picks(session, /^Supplier/, 'Acme');
	yield* picks(session, /^State/, 'Ordered');
	yield* Latch.close(rows);
	yield* session.click(button('Create product'));
	yield* session.settled;
	yield* session.follow('/products');
	yield* passes(session, isBehind(session));
	expect(session.rows()).toHaveLength(1);
	return trade;
});

test.concurrent.each([
	{ name: 'Archive', isArchived: false },
	{ name: 'Delete', isArchived: true }
])(
	'$name asks first and says that the number of products is unknown while an own one is late',
	({ name, isArchived }) =>
		run(
			Effect.gen(function* () {
				const { session, client } = yield* openWithLateProduct;
				if (isArchived) {
					yield* Effect.forkScoped(Effect.exit(client.ArchiveSupplier({ id: 'acme' })));
					yield* Effect.sleep('1 second');
				}
				yield* session.follow('/suppliers/acme');
				yield* passes(session, () => session.root.all(button(name)).length > 0);
				yield* session.click(button(name));
				yield* Effect.sleep('2 seconds');
				yield* session.settled;
				yield* session.wait('1 second');
				yield* session.settled;
				expect(textsIn(session, hanging).join()).toContain(
					'The number of products is unknown right now.'
				);
			})
		),
	LATE
);

test.concurrent(
	'a list says so while it shows the old name of a renamed supplier, and a list that names none says nothing',
	() =>
		run(
			Effect.gen(function* () {
				const { session, rows } = yield* openWithMug('/suppliers/acme');
				yield* visits(session, '/suppliers/acme/edit');
				yield* session.type(HtmlLocator.label('Name (optional)'), 'Brio');
				yield* Latch.close(rows);
				yield* session.click(button('Save'));
				yield* session.settled;
				yield* session.follow('/products');
				yield* passes(session, isBehind(session));
				expect(session.rows().join()).toContain('Acme');
				yield* visits(session, '/makers');
				expect(session.rows()).toHaveLength(1);
				yield* session.expect(BEHIND).toBeAbsent();
				yield* visits(session, '/products');
				yield* session.expect(BEHIND).toExist();
				yield* Latch.open(rows);
				yield* session.wait('2 seconds');
				yield* session.answered;
				yield* session.expect(BEHIND).toBeAbsent();
				expect(session.rows().join()).toContain('Brio');
			})
		),
	LATE
);

test.concurrent(
	'the short list of the dashboard says so while it lacks an own product',
	() =>
		run(
			Effect.gen(function* () {
				const { session } = yield* openWithLateProduct;
				yield* session.follow('/');
				yield* session.answered;
				const card = HtmlLocator.role('region', { name: 'On order' });
				expect(textsIn(session, card).join()).toMatch(/Mug.*Not up to date/);
			})
		),
	LATE
);

test.concurrent(
	'a filter offers the records it knows while an own one is late',
	() =>
		run(
			Effect.gen(function* () {
				const { client, open, rows } = yield* openTrade;
				const { commits } = yield* client.CreateClerk({ id: 'ada', name: 'Ada' });
				yield* client.ClerkDetails({ id: 'ada' }, { atLeast: commits });
				const session = yield* open('/clerks/new', 'office', true);
				yield* session.type(HtmlLocator.label('Name (optional)'), 'Ben');
				yield* Latch.close(rows);
				yield* session.click(button('Create clerk'));
				yield* session.settled;
				yield* session.follow('/tickets');
				yield* session.settled;
				yield* session.click(button('All resolvers'));
				yield* passes(session, () => textsIn(session, option).includes('Ada'));
				expect(textsIn(session, option)).not.toContain('Ben');
			})
		),
	LATE
);

test(
	'an export waits for an own product that is late, and the file has it',
	() =>
		run(
			Effect.gen(function* () {
				const { session, rows } = yield* openWithLateProduct;
				yield* session.click(button('Export 1 product'));
				yield* Effect.sleep('11 seconds');
				yield* session.settled;
				expect(saved).toEqual([]);
				yield* Latch.open(rows);
				yield* Effect.repeat(Effect.andThen(session.wait('1 second'), session.answered), {
					until: () => saved.length > 0,
					times: 20
				});
				expect((yield* linesOf).join()).toContain('Mug with a lid');
			})
		),
	LATE
);
