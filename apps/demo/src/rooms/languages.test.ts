import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: [] };
vi.setConfig({ testTimeout: 60_000 });

const [studio] = set.rooms;
if (!studio) throw new Error('no room');

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const english = HtmlLocator.role('textbox', { name: 'Title (English)' });
const german = HtmlLocator.role('textbox', { name: 'Title (German, optional)' });
const alert = HtmlLocator.role('alert');
const badge = Locator.inside(surface, Locator.attr('data-slot', 'missing'));
const shown = (text: string) => Locator.inside(surface, Locator.text(text));

const openForm = Effect.gen(function* () {
	const { url, client } = yield* startDemo(few);
	const session = yield* visit(url, { url: `/rooms/${studio.id}/edit` });
	yield* session.answered;
	return {
		client,
		session,
		save: Effect.andThen(session.click(button('Save')), session.answered),
		stored: Effect.map(client.RoomDetails({ id: studio.id }), (found) => found?.record)
	};
});

test('two languages stand in one form, each with its name and its language, and without a switch', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openForm;
			yield* session.expect(english).toHaveValue('Photo studio');
			yield* session.expect(english).toHaveAttribute('lang', 'en');
			yield* session.expect(german).toHaveValue('Fotostudio');
			yield* session.expect(german).toHaveAttribute('lang', 'de');
			yield* session.expect(HtmlLocator.role('radiogroup')).toBeAbsent();
		})
	));

test('a text that is empty in one language is missing until both have one or none has', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* openForm;
			yield* session.expect(badge).toBeAbsent();
			yield* session.expect(shown('No missing texts')).toExist();
			yield* session.type(german, ' ');
			yield* session.expect(badge).toHaveCount(1);
			yield* session.expect(shown('Title is missing in German.')).toExist();
			yield* session.type(english, '');
			yield* session.expect(badge).toBeAbsent();
			yield* session.type(english, 'Studio');
			yield* save;
			yield* session.expect(surface).toBeAbsent();
			expect((yield* stored)?.title?.en).toBe('Studio');
		})
	));

test('a required language is refused at its input, and beside Save it is a link', () =>
	run(
		Effect.gen(function* () {
			const { session, save, stored } = yield* openForm;
			yield* session.type(english, '');
			yield* save;
			yield* session.expect(alert).toHaveText('Enter a title in English.');
			yield* session.expect(english).toHaveAttribute('aria-invalid', 'true');
			yield* session.expect(german).toHaveAttribute('aria-invalid', false);
			yield* session.expect(shown('Not saved. Check Title in English.')).toExist();
			yield* session.expect(Locator.inside(surface, button('Title in English'))).toExist();
			expect(yield* stored).toMatchObject({ title: studio.title });
		})
	));

test('a change in English and one in German by two people are both kept, and the history names each', () =>
	run(
		Effect.gen(function* () {
			const { client, session, save, stored } = yield* openForm;
			yield* session.type(english, 'Studio');
			yield* session.expect(shown('Was Photo studio')).toExist();
			yield* client.ChangeRoom({ roomId: studio.id, changes: { title: { de: 'Atelier' } } });
			yield* save;
			expect((yield* stored)?.title).toEqual({ en: 'Studio', de: 'Atelier' });
			yield* session
				.expect(Locator.text('Title (English) Photo studio →changed to Studio'))
				.toExist();
			yield* session
				.expect(Locator.text('Title (German) Fotostudio →changed to Atelier'))
				.toExist();
		})
	));

test('a form that is saving locks the inputs of both languages', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* openForm;
			yield* session.type(english, 'Studio');
			yield* session.hold(['ChangeRoom']);
			yield* session.click(button('Save'));
			yield* session.expect(english).toHaveAttribute('readonly', '');
			yield* session.expect(german).toHaveAttribute('readonly', '');
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
		})
	));

test('a search finds a room by its text in every language', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* startDemo(few);
			const found = (search: string) => client.RoomCount({ search, filters: {} });
			const studios = set.rooms.filter(({ title }) => title.en === 'Photo studio');
			const german = studios.filter(({ title }) => title.de === 'Fotostudio');
			expect(studios.length).toBeGreaterThan(german.length);
			expect(yield* found('photo studio')).toBe(studios.length);
			expect(yield* found('fotostudio')).toBe(german.length);
			expect(yield* found('jalousien')).toBeGreaterThan(0);
		})
	));
