import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { partsChange } from '#repo/core';
import { generateFixtures } from '../fixtures.ts';
import { surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const RECEPTION = '10';
const screws = set.parts.find(({ name }) => name === 'Wood screws');
const { id, sizes } = screws ?? { id: '', sizes: [] };

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;
const textsOf = (session: Session, target: Locator.Locator) =>
	session.root.all(target).map(Locator.textOf);
const table = HtmlLocator.role('region', { name: 'Sizes' });
const cellsIn = (session: Session, tag: string) =>
	textsOf(session, Locator.inside(table, Locator.tag(tag)));
const history = Locator.inside(Locator.tag('ol'), Locator.tag('p'));

test('a record shows its parts as a table, its row their number, and its history each change', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/parts/${id}` });
			yield* session.answered;
			expect(cellsIn(session, 'th')).toEqual(['Name', 'Price', 'Pieces per pack']);
			expect(cellsIn(session, 'td')).toEqual([
				'6 × 120 mm',
				'€19.50',
				'50',
				'5 × 60 mm',
				'€14.90',
				'100',
				'4 × 40 mm',
				'€12.00',
				'200'
			]);
			const told = textsOf(session, history);
			expect(told).toEqual(
				expect.arrayContaining([
					'Size 6 × 120 mm added',
					'Size 4 × 40 mm, Price €11.00 →changed to €12.00',
					'Size 3.5 × 30 mm removed',
					'Sizes: Order changed'
				])
			);
			yield* session.follow('/parts');
			yield* session.answered;
			const rows = session.rows();
			expect(rows.find((row) => row.startsWith('Wood screws'))).toContain('€6.203 sizes');
			expect(rows.find((row) => row.startsWith('Hinge'))).toContain('€4.90-');
		})
	));

test('the office changes a price of a size in the form, and the reception finds no sizes there', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* visit(url, { url: `/parts/${id}/edit` });
			yield* session.answered;
			const [first] = sizes;
			yield* session.click(HtmlLocator.role('button', { name: /^16 × 120 mm/ }));
			yield* session.type(
				Locator.inside(
					HtmlLocator.role('group', { name: 'Size 1' }),
					HtmlLocator.label('Price', { exact: false })
				),
				'21'
			);
			yield* session.click(HtmlLocator.role('button', { name: 'Save' }));
			yield* session.answered;
			const found = yield* client.PartDetails({ id });
			expect(found?.record.sizes).toEqual([{ ...first, price: 21 }, ...sizes.slice(1)]);

			const other = yield* visit(url, { url: `/parts/${id}/edit`, person: RECEPTION });
			yield* other.answered;
			yield* other.expect(Locator.inside(surface, HtmlLocator.label('Name'))).toExist();
			yield* other
				.expect(Locator.inside(surface, Locator.text('Sizes', { exact: false })))
				.toBeAbsent();
			yield* other.type(HtmlLocator.label('Name'), 'Screws');
			yield* other.click(HtmlLocator.role('button', { name: 'Save' }));
			yield* other.answered;
			const after = yield* client.PartDetails({ id });
			expect(after?.record).toMatchObject({ name: 'Screws', sizes: found?.record.sizes });
		})
	));

test('a change of many sizes tells ten lines, and the rest on demand', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const added = Array.from({ length: 12 }, (_, n) => ({
				id: `long-${n}`,
				name: `7 × ${200 + n} mm`,
				price: 20,
				pack: 50
			}));
			yield* client.UpdatePart({
				id,
				revision: 2,
				changes: { sizes: partsChange(sizes, [...sizes, ...added]) }
			});
			const session = yield* visit(url, { url: `/parts/${id}` });
			yield* session.answered;
			const lines = () => textsOf(session, history).filter((line) => line.startsWith('Size 7 ×'));
			expect(lines()).toHaveLength(10);
			yield* session.click(HtmlLocator.role('button', { name: /^Show all/ }));
			expect(lines()).toEqual(added.map(({ name }) => `Size ${name} added`));
		})
	));

test('the reception finds no trace of the sizes', () =>
	run(
		Effect.gen(function* () {
			const { url, client, traffic } = yield* startDemo(few);
			const session = yield* visit(url, { person: RECEPTION, url: `/parts/${id}` });
			yield* session.answered;
			yield* session.expect(table).toBeAbsent();
			const cheaper = sizes.map((size) => ({ ...size, price: 1 }));
			yield* client.UpdatePart({
				id,
				revision: 2,
				changes: { sizes: partsChange(sizes, cheaper) }
			});
			yield* session.follow('/parts');
			yield* session.answered;
			yield* session.expect(Locator.text('Sizes', { exact: false })).toBeAbsent();
			expect(traffic.map(({ answered }) => answered).join()).not.toMatch(/× \d+ mm|Order/);
		})
	));
