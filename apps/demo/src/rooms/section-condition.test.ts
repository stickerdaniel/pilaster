import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Rooms } from './Rooms.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [studio] = set.rooms;
if (!studio) throw new Error('a set without a room');

const UNUSED = 'Not in use: members cannot book.';
const input = (name: string) => Locator.inside(surface, HtmlLocator.label(name));
const unused = Locator.inside(
	surface,
	Locator.and(HtmlLocator.role('status'), Locator.text(UNUSED, { exact: false }))
);

test.each(['dialog', 'panel', 'page'] as const)(
	'a form that is set to a %s closes the inputs of a section while its condition does not hold',
	(shape) => {
		Object.assign(Rooms.update, { shape });
		const views = pagesWith({});
		return Effect.gen(function* () {
			const { url, client } = yield* startDemo({ ...set, bookings: [] });
			const session = yield* visit(url, { url: `/rooms/${studio.id}/edit`, views });
			yield* session.answered;
			const bookable = HtmlLocator.role('checkbox', { name: 'Bookable by members' });
			const rules = ['Shortest booking', 'Opening time', 'Slot length'];
			yield* session.expect(Locator.and(surface, Locator.attr('data-shape', shape))).toExist();
			yield* session.expect(unused).toBeAbsent();
			yield* session.click(bookable);
			yield* session.expect(unused).toExist();
			for (const name of rules) yield* session.expect(input(name)).toHaveAttribute('readonly', '');
			yield* session.expect(input('Capacity')).toHaveAttribute('readonly', false);
			yield* session.click(bookable);
			yield* session.expect(unused).toBeAbsent();
			yield* session.expect(input('Shortest booking')).toHaveAttribute('readonly', false);
			yield* session.click(bookable);
			yield* session.click(button('Save'));
			yield* session.answered;
			const saved = yield* client.RoomDetails({ id: studio.id });
			expect(saved?.record).toEqual({ ...studio, bookable: false });
		}).pipe(Effect.scoped, Effect.runPromise);
	}
);
