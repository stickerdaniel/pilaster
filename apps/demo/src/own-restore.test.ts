import * as Effect from 'effect/Effect';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { GUEST, OFFICE, openYard } from './testing/crates.ts';

const shown = (text: string) => Locator.text(text, { exact: false });
const badge = Locator.attr('data-slot', 'badge');
const oak = { id: 'oak', name: 'Oak crate' };
const pine = { id: 'pine', name: 'Pine crate' };
const elm = { id: 'elm', name: 'Elm crate' };
const box = { id: 'box', name: 'Box crate' };

test('Undo runs the restore of the project, and a person without its right gets the question', () =>
	Effect.gen(function* () {
		const { client, openCrates } = yield* openYard;
		yield* client.CreateCrate(oak);
		const office = yield* openCrates('/crates/oak');
		yield* office.click(button('Archive'));
		yield* office.answered;
		yield* office.expect(surface).toBeAbsent();
		yield* office.expect(button('Bring back')).toExist();
		yield* office.click(button('Undo'));
		yield* office.answered;
		yield* office.expect(shown('Oak crate brought back')).toExist();
		yield* office.expect(badge).toBeAbsent();

		const guest = yield* openCrates('/crates/oak', GUEST);
		yield* guest.click(button('Archive'));
		yield* guest.expect(Locator.inside(surface, button('Archive crate'))).toExist();
		yield* guest.expect(badge).toBeAbsent();
		yield* guest.click(Locator.inside(surface, button('Archive crate')));
		yield* guest.answered;
		yield* guest.expect(shown('Oak crate archived')).toExist();
		yield* guest.expect(badge).toHaveText('Archived');
		yield* guest.expect(button('Undo')).toBeAbsent();
		yield* guest.expect(button('Bring back')).toBeAbsent();
		yield* guest.expect(shown('It is read-only. Restore it to use it again.')).toBeAbsent();
	}).pipe(Effect.scoped, Effect.runPromise));

test.each([
	['the office', OFFICE, ['Oak crate', 'Pine crate', 'Box crate']],
	['a person who may not see the spare ones', GUEST, ['Oak crate', 'Box crate']]
])('the page of a record marks each archived one it refers to, for %s', (_, person, marked) =>
	Effect.gen(function* () {
		const { client, clientOf, open } = yield* openYard;
		yield* Effect.forEach([oak, pine, elm, box], (crate) => client.CreateCrate(crate));
		yield* client.CreateTruck({
			id: 'van',
			name: 'Van',
			driverId: null,
			crateId: 'oak',
			spareIds: ['pine', 'elm'],
			loads: [
				{ id: 'first', name: 'First', seal: 'A1', crateId: 'box' },
				{ id: 'second', name: 'Second', seal: 'B2', crateId: 'elm' }
			]
		});
		yield* Effect.forEach(['oak', 'pine', 'box'], (id) =>
			Effect.flatMap(client.ArchiveCrate({ id }), ({ commits }) =>
				client.CrateDetails({ id }, { atLeast: commits })
			)
		);
		const session = yield* open('/trucks/van', person);
		const boxes = ['li', 'div'].flatMap((tag) => session.root.all(Locator.tag(tag)));
		const texts = new Set(boxes.map((node) => Locator.textOf(node)));
		const markedIn = [oak, pine, elm, box].flatMap(({ name }) =>
			texts.has(`${name}Archived`) ? [name] : []
		);
		expect(markedIn).toEqual(marked);
		const found = yield* (yield* clientOf(person)).TruckDetails({ id: 'van' });
		const told = Object.values(found?.archivedReferences ?? {}).flat();
		expect(told.includes('pine')).toBe(person === OFFICE);
	}).pipe(Effect.scoped, Effect.runPromise)
);
