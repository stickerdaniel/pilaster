import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set, manifest } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const { L1, L2, L3, L4, L5 } = manifest;

type Session = Effect.Success<ReturnType<typeof visit>>;

const name = HtmlLocator.label('Name');
const floor = HtmlLocator.label('Floor (optional)');
const alert = HtmlLocator.role('alert');
const shown = (text: string) => Locator.text(text);
const rowOf = (id: string | undefined) => {
	const found = set.locations.find((location) => location.id === id);
	return `${found?.name}${found?.floor ?? '-'}`;
};
const cells = (session: Session) => session.rows().map((row) => row.replace(/EditArchive$/, ''));

test('a person sorts the locations by floor, creates one and moves it to another floor', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const session = yield* visit(url, { url: '/locations' });
		yield* session.answered;
		yield* session.expect(shown('30 locations')).toExist();
		expect(cells(session)).toEqual(L1.locationIds.map(rowOf));

		yield* session.click(button('Floor'));
		yield* session.answered;
		expect(session.history.current().url).toBe('/locations?sort=floor.asc');
		expect(cells(session)).toEqual(L2.locationIds.map(rowOf));

		yield* session.follow('/locations');
		yield* session.answered;
		yield* session.click(button('New location'));
		yield* session.answered;
		yield* session.type(floor, L3.floor);
		yield* session.click(button('Create location'));
		expect(session.root.all(alert).map(Locator.textOf)).toEqual(['Enter a name.']);
		yield* session.expect(surface).toExist();

		yield* session.type(name, L4.name);
		yield* session.click(button('Create location'));
		yield* session.answered;
		yield* session.expect(surface).toBeAbsent();
		expect(cells(session)[0]).toBe(`${L4.name}${L4.floor}`);

		yield* session.follow(`/locations/${L5.locationId}/edit`);
		yield* session.answered;
		yield* session.type(floor, L5.floor);
		yield* session.click(button('Save'));
		yield* session.answered;
		yield* session.follow('/locations');
		yield* session.answered;
		const { name: moved } = set.locations.find(({ id }) => id === L5.locationId) ?? {};
		expect(cells(session)).toContain(`${moved}${L5.floor}`);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a person sees the floor that they saved while the list still waits for its answer', () =>
	Effect.gen(function* () {
		const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
		const session = yield* visit(url, { url: '/locations' });
		yield* session.answered;
		const id = L1.locationIds[0];
		const { name: moved } = set.locations.find((location) => location.id === id) ?? {};
		yield* session.follow(`/locations/${id}/edit`);
		yield* session.answered;
		yield* session.type(floor, 'Attic');
		const late = yield* session.delayNext('LocationPage');
		yield* session.click(button('Save'));
		yield* session.until(late.caught);
		yield* session.expect(surface).toBeAbsent();
		expect(cells(session)[0]).toBe(`${moved}Attic`);
		yield* late.release;
		yield* session.answered;
		expect(cells(session)[0]).toBe(`${moved}Attic`);
	}).pipe(Effect.scoped, Effect.runPromise));
