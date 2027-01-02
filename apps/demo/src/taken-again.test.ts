import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface, visit } from './testing/app.ts';
import { within } from './testing/forms.ts';
import { openVenue } from './testing/venue.ts';

const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);
const undo = Locator.inside(toast, HtmlLocator.role('button', { name: 'Undo' }));
const name = within(HtmlLocator.label('Name'));

const open = (url: string, isRenamed = false) =>
	Effect.gen(function* () {
		const venue = yield* openVenue;
		const { client } = venue;
		yield* venue.addLocation('annex', 'Harbour');
		if (isRenamed) {
			const found = yield* client.LocationDetails({ id: 'annex' });
			const revision = found?.record.revision ?? 0;
			const input = { id: 'annex', revision, changes: { name: 'Pier' } };
			const { commits } = yield* client.UpdateLocation(input);
			yield* client.LocationDetails({ id: 'annex' }, { atLeast: commits });
		}
		const session = yield* visit('', {
			url,
			person: venue.idOf('office'),
			views: venue.views,
			measured: true
		});
		yield* session.answered;
		const press = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
		const nameOf = (id: string) =>
			Effect.map(client.LocationDetails({ id }), (found) => found?.record.name);
		return { ...venue, ...session, press, nameOf };
	});

test('an undo leaves a name to the location that took it meanwhile, and says so', () =>
	Effect.gen(function* () {
		const page = yield* open('/locations/annex/edit');
		yield* page.type(name, 'Pier');
		yield* page.press(within(button('Save')));
		yield* page.expect(surface).toBeAbsent();
		yield* page.addLocation('boat', 'Harbour');
		yield* page.press(undo);
		yield* page.expect(toast).toHaveText(/The change stays.*This name is taken\./s);
		expect([yield* page.nameOf('annex'), yield* page.nameOf('boat')]).toEqual(['Pier', 'Harbour']);
	}).pipe(Effect.scoped, Effect.runPromise));

test('going back leaves a name to the location that took it meanwhile, and says so beside it', () =>
	Effect.gen(function* () {
		const page = yield* open('/locations/annex', true);
		yield* page.addLocation('boat', 'Harbour');
		yield* page.press(HtmlLocator.role('button', { name: /^Go back to this/ }));
		yield* page.press(within(HtmlLocator.role('button', { name: /^Bring back/ })));
		yield* page
			.expect(within(HtmlLocator.role('group', { name: 'Name' })))
			.toHaveText(/This name is taken\./);
		expect([yield* page.nameOf('annex'), yield* page.nameOf('boat')]).toEqual(['Pier', 'Harbour']);
	}).pipe(Effect.scoped, Effect.runPromise));
