import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { generateFixtures, threeBookings } from '../fixtures.ts';
import { button, searchField, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { bookings } from './reads.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const three = threeBookings(set);
const sevenPages = { ...set, bookings: set.bookings.slice(0, 175) };
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const everything = { search: '', status: null, sortBy: 'start', descending: false } as const;
const ofPage = (page: number, size = 25) => set.bookings.slice((page - 1) * size, page * size);
const idsOnPage = (page: number, size?: number) => ofPage(page, size).map(({ id }) => id);
const cursorOfPage = (page: number, size = 25) => {
	const before = set.bookings[(page - 1) * size - 1];
	return before ? `${before.start}:${before.id}` : null;
};
const urlOfPage = (page: number) =>
	`/bookings?page=${page}&cursor=${encodeURIComponent(`${cursorOfPage(page)}`)}`;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const serverLife = Scope.makeUnsafe();
let shared: Effect.Success<ReturnType<typeof startDemo>>;
beforeAll(async () => {
	shared = await Effect.runPromise(Effect.provideService(startDemo(set), Scope.Scope, serverLife));
});
afterAll(() => Effect.runPromise(Scope.close(serverLife, Exit.void)));

const cursors = (inputs: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
	inputs.map(({ after }) => after).sort();
const windowOf = (page: number) => [page - 1, page, page + 1].map((n) => cursorOfPage(n)).sort();

test('the first visit shows a full page of placeholders, the second one 3 for 3 bookings', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(three);
			const store = yield* KeyValueStore.KeyValueStore;
			yield* Effect.scoped(
				Effect.gen(function* () {
					const first = yield* visit(url, { store, held: true });
					expect(first.rows()).toHaveLength(25);
					yield* first.answered;
					expect(first.codes()).toEqual(['1', '2', '3']);
				})
			);
			const second = yield* visit(url, { store, held: true });
			expect(second.rows()).toEqual(['', '', '']);
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('a remembered zero shows the empty state before the answer', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: [] });
			const store = yield* KeyValueStore.KeyValueStore;
			yield* Effect.scoped(Effect.flatMap(visit(url, { store }), ({ answered }) => answered));
			const second = yield* visit(url, { store, held: true });
			expect(second.rows()).toEqual(['No bookings.']);
			yield* second.expect(HtmlLocator.role('status')).toHaveText('');
		}).pipe(Effect.provide(KeyValueStore.layerMemory))
	));

test('an empty list names its records, and a search or a filter without a match says so', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo({ ...set, bookings: [] });
			const messageAt = (address: string) =>
				Effect.gen(function* () {
					const list = yield* visit(url, { url: address });
					yield* list.answered;
					return list.rows();
				});
			expect(yield* messageAt('/bookings')).toEqual(['No bookings.']);
			expect(yield* messageAt('/bookings?search=amber')).toEqual(['No results.']);
			expect(yield* messageAt('/bookings?status=confirmed')).toEqual(['No results.']);
		})
	));

test('placeholder bars keep their widths between renders and differ between neighbours', () =>
	run(
		Effect.gen(function* () {
			const widths = Effect.map(visit(shared.url, { held: true }), ({ root }) =>
				root
					.all(Locator.attr('data-slot', 'skeleton'))
					.flatMap((bar) => ('attrs' in bar && bar.attrs?.['style'] ? [bar.attrs['style']] : []))
			);
			const [first, second] = yield* Effect.all([widths, widths]);
			expect(first).toHaveLength(25 * 6);
			expect(second).toEqual(first);
			expect(first[0]).not.toBe(first[1]);
			expect(first[0]).not.toBe(first[6]);
		})
	));

test('a screen reader hears one status while loading and none of the placeholders', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url, { held: true });
			yield* list.expect(HtmlLocator.role('status')).toHaveText('Loading bookings...');
			yield* list.expect(HtmlLocator.role('row')).toHaveCount(1);
			yield* list.answered;
			yield* list.expect(HtmlLocator.role('status')).toHaveText('');
			yield* list.expect(HtmlLocator.role('row')).toHaveCount(26);
		})
	));

test('each step of a walk paints the next page before the answer and loads its window', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			yield* list.answered;
			expect(cursors(list.inputs('BookingPage'))).toEqual([cursorOfPage(2), null].sort());
			for (const page of [2, 3, 4, 5, 6]) {
				yield* list.hold();
				yield* list.click(button('Go to next page'));
				expect(list.codes()).toEqual(idsOnPage(page));
				yield* list.answered;
				expect(cursors(list.inputs('BookingPage'))).toEqual(windowOf(page));
			}
			yield* list.click(button('Go to previous page'));
			expect(list.codes()).toEqual(idsOnPage(5));
			yield* list.answered;
			expect(cursors(list.inputs('BookingPage'))).toEqual(windowOf(5));
		})
	));

test('focus and a command reload the window of page 6, and a neighbour shows its new value', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(sevenPages);
			const list = yield* visit(url);
			for (const page of [2, 3, 4, 5, 6]) {
				yield* list.answered;
				yield* list.click(button('Go to next page'));
				expect(list.codes()).toEqual(idsOnPage(page));
			}
			yield* list.answered;
			list.inputs('BookingPage');

			const neighbour = sevenPages.bookings.slice(150).find(({ status }) => status === 'confirmed');
			if (!neighbour) throw new Error('page 7 holds no confirmed booking');
			const { id: bookingId, roomId } = neighbour;
			const receipt = yield* client.CancelBooking({ bookingId, roomId });
			yield* client.BookingCount(everything, { atLeast: receipt });
			yield* list.setVisible(false);
			yield* list.setVisible(true);
			yield* list.answered;
			expect(cursors(list.inputs('BookingPage'))).toEqual(windowOf(6));

			const { id = '' } = ofPage(6).find(({ status }) => status === 'confirmed') ?? {};
			yield* list.pick(id, 'Cancel booking');
			yield* list.click(button('Cancel booking'));
			yield* list.answered;
			expect(cursors(list.inputs('BookingPage'))).toEqual(windowOf(6));

			yield* list.hold();
			yield* list.click(button('Go to next page'));
			const row = list.rows()[list.codes().indexOf(bookingId)];
			expect(row).toContain('Canceled');
			yield* list.answered;
		})
	));

test('a long walk keeps every page for an hour, then only the ones around the current page', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			for (const page of [2, 3, 4, 5, 6]) {
				yield* list.answered;
				yield* list.click(button('Go to next page'));
				expect(list.codes()).toEqual(idsOnPage(page));
			}
			yield* list.answered;
			const listing = {
				search: '',
				filters: {},
				sort: { by: 'start', descending: false },
				take: 25
			} as const;
			const kept = Effect.filter([1, 2, 3, 4, 5, 6, 7, 8], (page) =>
				Effect.map(
					list.cached(bookings.ReadPage, { listing, cursor: cursorOfPage(page) }),
					({ _tag }) => _tag === 'Success'
				)
			);
			yield* list.wait('10 minutes');
			expect(yield* kept).toEqual([1, 2, 3, 4, 5, 6, 7]);
			yield* list.wait('1 hour');
			expect(yield* kept).toEqual([5, 6, 7]);
		})
	));

test('a page change writes one history entry and Back returns to the page before', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			yield* list.answered;
			yield* list.click(button('Go to next page'));
			yield* list.answered;
			yield* list.click(button('Go to next page'));
			yield* list.answered;
			expect(list.history.entries()).toHaveLength(3);
			list.history.go(-1);
			yield* list.settled;
			expect(list.codes()).toEqual(idsOnPage(2));
			yield* list.answered;
			yield* list.expect(Locator.text('Page 2 of 40')).toExist();
		})
	));

test('Back after ten minutes on a record shows the rows and their menus before any answer', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url, { url: urlOfPage(3) });
			const menus = () => list.root.all(HtmlLocator.role('button', { name: /^Actions for BK-/ }));
			yield* list.answered;
			expect(menus()).toHaveLength(25);
			yield* list.follow(`/bookings/${idsOnPage(3)[0]}`);
			yield* list.answered;
			yield* list.wait('10 minutes');
			yield* list.answered;
			yield* list.hold();
			list.history.go(-1);
			yield* list.settled;
			expect(list.codes()).toEqual(idsOnPage(3));
			expect(menus()).toHaveLength(25);
			yield* list.expect(Locator.text('Page 3 of 40')).toExist();
		})
	));

test('the total stays through paging and changes with the filter', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			yield* list.answered;
			const before = list.root.frames().length;
			for (const page of [2, 3, 4]) {
				yield* list.click(button('Go to next page'));
				yield* list.answered;
				expect(list.codes()).toEqual(idsOnPage(page));
			}
			yield* list.click(button('Go to last page'));
			yield* list.answered;
			expect(list.codes()).toEqual(idsOnPage(40));
			const frames = list.root.frames().slice(before);
			expect(frames.some((text) => text.includes('Loading bookings...'))).toBe(true);
			expect(frames.filter((text) => !/1,000 bookings.*of 40$/.test(text))).toEqual([]);

			yield* list.type(searchField, manifest.B3.term);
			yield* list.wait('300 millis');
			yield* list.answered;
			expect(list.codes()).toEqual(manifest.B3.bookingIds);
			yield* list.expect(Locator.text('3 bookings')).toExist();
			yield* list.expect(Locator.text('Page 1 of 1')).toExist();
		})
	));

test('the jump to the last page lands on the remainder of the filtered list', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url, { url: '/bookings?search=amber+studio' });
			yield* list.answered;
			yield* list.click(button('Go to last page'));
			yield* list.answered;
			expect(list.codes()).toHaveLength(4);
			yield* list.expect(Locator.text('Page 2 of 2')).toExist();
			yield* list.expect(button('Go to next page')).toHaveAttribute('aria-disabled', 'true');
		})
	));

test('Previous works after a reload on page 3', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url, { url: urlOfPage(3) });
			yield* list.answered;
			expect(list.codes()).toEqual(idsOnPage(3));
			yield* list.click(button('Go to previous page'));
			expect(list.codes()).toEqual(idsOnPage(2));
			yield* list.answered;
			yield* list.click(button('Go to previous page'));
			yield* list.answered;
			expect(list.codes()).toEqual(idsOnPage(1));
			expect(list.history.current().url).toBe('/bookings');
		})
	));

test('a copied address restores search, filter, sort, size and page without the defaults', () =>
	run(
		Effect.gen(function* () {
			const first = yield* visit(shared.url, {
				url: '/bookings?status=confirmed&page_size=50'
			});
			yield* first.answered;
			yield* first.type(searchField, 'amber');
			yield* first.wait('300 millis');
			yield* first.answered;
			yield* first.click(button('End'));
			yield* first.answered;
			yield* first.click(button('End'));
			yield* first.answered;
			yield* first.click(button('Go to next page'));
			yield* first.answered;
			const { url } = first.history.current();
			const query = new URLSearchParams(url.split('?')[1]);
			expect(Object.fromEntries(query)).toEqual({
				search: 'amber',
				status: 'confirmed',
				sort: 'end.desc',
				page: '2',
				page_size: '50',
				cursor: expect.any(String)
			});

			const amber = new Set(
				set.rooms.filter(({ name }) => /amber/i.test(name)).map(({ id }) => id)
			);
			const expected = set.bookings
				.filter(({ roomId, status }) => amber.has(roomId) && status === 'confirmed')
				.sort((a, b) => b.end - a.end || (a.id < b.id ? 1 : -1))
				.slice(50, 100)
				.map(({ id }) => id);
			expect(expected.length).toBeGreaterThan(0);

			const second = yield* visit(shared.url, { url });
			yield* second.answered;
			expect(second.codes()).toEqual(expected);
			yield* second.expect(searchField).toHaveValue('amber');

			yield* second.click(button('End'));
			yield* second.answered;
			yield* second.click(button('Clear'));
			yield* second.answered;
			yield* second.type(searchField, '');
			yield* second.wait('300 millis');
			yield* second.answered;
			expect(second.history.current().url).toBe('/bookings?page_size=50');
		})
	));

test.each([
	['unknown values', '/bookings?page=abc&page_size=7&sort=name.up&status=x&color=red', 1000],
	['a page without its cursor', '/bookings?page=3', 1000],
	['a cursor the server refuses', '/bookings?search=amber+studio&page=3&cursor=zzz', 29]
])('%s in the address fall back to the first page', (_, url, total) =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url, { url });
			yield* list.answered;
			expect(list.codes()[0]).toBe('1');
			yield* list.expect(Locator.text('Page 1 of')).toExist();
			yield* list.expect(Locator.text(`${total.toLocaleString('en')} bookings`)).toExist();
		})
	)
);

test('a search waits 300 ms after the last key and asks once', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			yield* list.answered;
			list.inputs('BookingPage');
			for (const text of ['q', 'qu', 'quill']) {
				yield* list.type(searchField, text);
				yield* list.wait('299 millis');
			}
			yield* list.expect(searchField).toHaveValue('quill');
			expect(list.inputs('BookingPage')).toEqual([]);
			yield* list.wait('1 millis');
			yield* list.answered;
			expect(list.inputs('BookingPage').map(({ search }) => search)).toEqual(['quill']);
			expect(list.codes()).toEqual(manifest.B3.bookingIds);
		})
	));

test('a new page size shows its rows while the first page of the old size is warm', () =>
	run(
		Effect.gen(function* () {
			const list = yield* visit(shared.url);
			yield* list.answered;
			yield* list.click(HtmlLocator.role('combobox', { name: 'Rows per page' }));
			yield* list.click(HtmlLocator.role('option', { name: '50' }));
			yield* list.answered;
			expect(list.codes()).toEqual(idsOnPage(1, 50));
			yield* list.expect(Locator.text('Page 1 of 20')).toExist();
		})
	));

test('a failed list keeps the frame with one error row and heals after the connection returns', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(three);
			yield* demo.cut;
			const list = yield* visit(demo.url);
			yield* list.answered;
			expect(list.rows()).toEqual(['Failed to load bookings. Trying again.']);
			yield* list.expect(HtmlLocator.role('columnheader')).toHaveCount(8);
			yield* list
				.expect(Locator.inside(Locator.tag('tbody'), Locator.tag('td')))
				.toHaveAttribute('colspan', '8');

			yield* demo.restore;
			yield* list.wait('2 seconds');
			yield* list.answered;
			expect(list.codes()).toEqual(['1', '2', '3']);
		})
	));

test('loaded rows stay during a cut and show the new state after it', () =>
	run(
		Effect.gen(function* () {
			const demo = yield* startDemo(three);
			const list = yield* visit(demo.url);
			yield* list.answered;
			yield* demo.cut;
			yield* list.setVisible(false);
			yield* list.setVisible(true);
			yield* list.answered;
			expect(list.codes()).toEqual(['1', '2', '3']);

			yield* demo.restore;
			yield* demo.client.RemoveBooking({
				bookingId: '2',
				roomId: three.bookings[1]?.roomId ?? ''
			});
			yield* list.wait('2 seconds');
			yield* list.answered;
			expect(list.codes()).toEqual(['1', '3']);
		})
	));
