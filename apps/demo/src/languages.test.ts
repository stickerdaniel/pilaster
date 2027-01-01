import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { GUEST } from './testing/board.ts';
import { alert, openForms, picker, within } from './testing/forms.ts';

const NONE = { en: '', de: '', fr: '' };
const lantern = {
	id: 'lantern',
	title: { en: '', de: 'Hafenlaterne', fr: 'Lanterne du port' },
	pieces: 2,
	teaser: { en: '', de: 'Sie hing am Hafen.', fr: '' },
	guide: NONE
};
const compass = {
	id: 'compass',
	title: { en: 'Pocket compass', de: 'Taschenkompass', fr: '' },
	pieces: 1,
	teaser: NONE,
	guide: { en: 'The needle points **north**.', de: '', fr: '' }
};

const opened = Effect.gen(function* () {
	const { client, visit } = yield* openForms;
	yield* client.CreateExhibit(compass);
	const { commits: atLeast } = yield* client.CreateExhibit(lantern);
	yield* client.ExhibitCount({ search: '', filters: {} }, { atLeast });
	const change = (changes: object, revision = 1) =>
		Effect.flatMap(
			client.UpdateExhibit({ id: 'lantern', revision, changes }),
			({ commits: atLeast }) => client.ExhibitDetails({ id: 'lantern' }, { atLeast })
		);
	const stored = Effect.map(client.ExhibitDetails({ id: 'lantern' }), (found) => found?.record);
	return { client, visit, change, stored };
});
type Session = Effect.Success<ReturnType<Effect.Success<typeof openForms>['visit']>>;

const input = (name: string) => within(HtmlLocator.role('textbox', { name }));
const text = (words: string) => within(Locator.text(words));
const inLanguage = (session: Session, language: string) =>
	session.root.all(Locator.attr('lang', language)).map(Locator.textOf);
const to = (session: Session, language: string) =>
	session.click(within(HtmlLocator.role('radio', { name: new RegExp(`^${language}`) })));
const counts = (session: Session) =>
	session.root.all(within(HtmlLocator.role('radio'))).map(Locator.textOf);

test('one switch shows the form in one language and counts what is missing in each', () =>
	Effect.gen(function* () {
		const { visit } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* session.expect(HtmlLocator.role('radiogroup', { name: 'Language' })).toExist();
		expect(counts(session)).toEqual(['English 2 missing ', 'German  ', 'French 1 missing ']);
		yield* session.expect(input('Title (English, optional)')).toHaveAttribute('lang', 'en');
		yield* session.expect(input('Title (German)')).toBeAbsent();
		yield* to(session, 'French');
		yield* session.expect(input('Title (French, optional)')).toHaveValue('Lanterne du port');
		yield* session.expect(input('Title (French, optional)')).toHaveAttribute('lang', 'fr');
		yield* session.expect(input('Title (English, optional)')).toBeAbsent();
		yield* session.type(input('Teaser (French, optional)'), 'Au port.');
		expect(counts(session)).toEqual(['English 2 missing ', 'German  ', 'French  ']);
		yield* session.expect(text('Title and Teaser are missing in English.')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('a refusal in a language that is out of sight is counted there and is a link beside Save', () =>
	Effect.gen(function* () {
		const { visit, stored } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* to(session, 'German');
		yield* session.type(input('Title (German)'), '');
		yield* to(session, 'English');
		yield* session.submit('Save');
		expect(counts(session)).toEqual([
			'English 2 missing ',
			'German 1 missing 1 problem',
			'French 1 missing '
		]);
		yield* session.click(within(button('Title in German')));
		yield* session.expect(alert).toHaveText('Enter a title in German.');
		yield* session.type(input('Title (German)'), 'Laterne');
		yield* session.expect(button('Title in German')).toBeAbsent();
		yield* session.submit('Save');
		expect((yield* stored)?.title).toEqual({ ...lantern.title, de: 'Laterne' });
	}).pipe(Effect.scoped, Effect.runPromise));

test('a rule of the record names its text in one language, and the form goes there', () =>
	Effect.gen(function* () {
		const { visit } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* to(session, 'French');
		yield* session.type(input('Title (French, optional)'), 'Hafenlaterne');
		yield* to(session, 'English');
		yield* session.submit('Save');
		yield* session.click(within(button('Title in French')));
		yield* session.expect(alert).toHaveText('This is the German title.');
		yield* session
			.expect(input('Title (French, optional)'))
			.toHaveAttribute('aria-invalid', 'true');
	}).pipe(Effect.scoped, Effect.runPromise));

test('a change in one language keeps what somebody else saved in another meanwhile', () =>
	Effect.gen(function* () {
		const { visit, change, stored } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* session.type(input('Title (English, optional)'), 'Harbour lantern');
		yield* change({ title: { fr: 'Fanal' }, teaser: { fr: 'Au port.' } });
		yield* session.submit('Save');
		yield* session.expect(HtmlLocator.role('dialog', { name: /^Edit/ })).toBeAbsent();
		expect(yield* stored).toMatchObject({
			title: { en: 'Harbour lantern', de: 'Hafenlaterne', fr: 'Fanal' },
			teaser: { ...lantern.teaser, fr: 'Au port.' },
			revision: 3
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a text that somebody else changed meanwhile is refused in its language, and one click takes theirs', () =>
	Effect.gen(function* () {
		const { visit, change, stored } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* session.type(input('Title (English, optional)'), 'Harbour lantern');
		yield* to(session, 'German');
		yield* session.type(input('Title (German)'), 'Laterne');
		yield* session.expect(text('Was Hafenlaterne')).toExist();
		yield* to(session, 'English');
		yield* change({ title: { de: 'Leuchte' } });
		yield* session.submit('Save');
		yield* session.click(within(button('Title in German')));
		yield* session.expect(alert).toHaveText(/changed it to Leuchte while you typed\.$/);
		yield* session.expect(input('Title (German)')).toHaveValue('Laterne');
		yield* session.click(button('Use Leuchte for title in German'));
		yield* session.expect(input('Title (German)')).toHaveValue('Leuchte');
		yield* session.submit('Save');
		expect((yield* stored)?.title).toEqual({
			en: 'Harbour lantern',
			de: 'Leuchte',
			fr: 'Lanterne du port'
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a locked text is locked in every language and counts as missing in none', () =>
	Effect.gen(function* () {
		const { visit } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit', GUEST);
		expect(counts(session)).toEqual(['English 1 missing ', 'German  ', 'French  ']);
		for (const [language, name] of [
			['English', 'Teaser (English)'],
			['German', 'Teaser (German)'],
			['French', 'Teaser (French)']
		] as const) {
			yield* to(session, language);
			yield* session.expect(input(name)).toHaveAttribute('readonly', '');
		}
	}).pipe(Effect.scoped, Effect.runPromise));

test('a form asks before it drops a change in a language that is out of sight', () =>
	Effect.gen(function* () {
		const { visit } = yield* opened;
		const session = yield* visit('/exhibits/lantern/edit');
		yield* to(session, 'French');
		yield* session.type(input('Title (French, optional)'), 'Fanal');
		yield* to(session, 'English');
		yield* session.expect(text('1 unsaved change')).toExist();
		yield* session.submit('Cancel');
		yield* session.expect(Locator.text('Discard what you typed?')).toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

test('an own action changes the texts of the languages it names, and suggests a text in each', () =>
	Effect.gen(function* () {
		const { visit, stored } = yield* opened;
		const session = yield* visit('/exhibits/lantern');
		yield* session.pressButton('Lend');
		yield* session.type(within(HtmlLocator.label('Pieces')), '1');
		yield* session.expect(input('Teaser (English, optional)')).toHaveValue('We show 1 of them.');
		yield* session.type(input('Teaser (English, optional)'), 'We show one.');
		yield* to(session, 'German');
		yield* session.expect(input('Teaser (German, optional)')).toHaveValue('Sie hing am Hafen.');
		yield* to(session, 'French');
		yield* session.expect(input('Teaser (French, optional)')).toHaveValue('Nous en montrons 1.');
		yield* session.type(within(HtmlLocator.label('Pieces')), '');
		yield* session.expect(input('Teaser (French, optional)')).toHaveValue('');
		yield* to(session, 'English');
		yield* session.expect(input('Teaser (English, optional)')).toHaveValue('We show one.');
		yield* session.type(within(HtmlLocator.label('Pieces')), '1');
		yield* to(session, 'French');
		yield* session.expect(input('Teaser (French, optional)')).toHaveValue('Nous en montrons 1.');
		yield* session.submit('Lend exhibit');
		expect(yield* stored).toMatchObject({
			pieces: 1,
			teaser: { en: 'We show one.', de: 'Sie hing am Hafen.', fr: 'Nous en montrons 1.' }
		});
	}).pipe(Effect.scoped, Effect.runPromise));

test('a list, a page, a history and a choice show the first text that exists, with its language', () =>
	Effect.gen(function* () {
		const { client, visit, change } = yield* opened;
		yield* change({ title: { fr: 'Fanal' } });
		const list = yield* visit('/exhibits');
		expect(list.rows().map((row) => row.slice(0, 36))).toEqual([
			expect.stringMatching(/^Hafenlaterne\(German\)Sie hing/),
			expect.stringMatching(/^Pocket compass-1/)
		]);
		expect(inLanguage(list, 'de')).toEqual(['Hafenlaterne', 'Sie hing am Hafen.']);

		const page = yield* visit('/exhibits/lantern');
		const heading = HtmlLocator.role('heading', { level: 1 });
		yield* page.expect(heading).toHaveText('Hafenlaterne (German)');
		yield* page.expect(heading).toHaveAttribute('lang', 'de');
		yield* page
			.expect(Locator.and(Locator.attr('aria-current', 'page'), Locator.tag('li')))
			.toHaveAttribute('lang', 'de');
		yield* page.expect(Locator.text('Title (French) Lanterne du port →changed to Fanal')).toExist();
		expect(inLanguage(page, 'fr')).toEqual(['Fanal', 'Lanterne du port', 'Fanal']);

		const { commits: atLeast } = yield* client.CreateLoan({
			id: 'north',
			museum: 'North',
			due: null,
			exhibitId: 'lantern'
		});
		yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
		const loans = yield* visit('/loans');
		expect(loans.rows()).toEqual([expect.stringContaining('Hafenlaterne (German)')]);
		const form = yield* visit('/loans/north/edit');
		yield* form.expect(picker('Exhibit (optional)')).toHaveText('Hafenlaterne (German)');
		const german = Locator.attr('lang', 'de');
		yield* form.expect(Locator.inside(picker('Exhibit (optional)'), german)).toExist();
		yield* form.click(picker('Exhibit (optional)'));
		yield* form.expect(Locator.inside(HtmlLocator.role('option'), german)).toExist();
		const options = form.root.all(HtmlLocator.role('option')).map(Locator.textOf);
		expect(options.filter((text) => text !== 'New exhibit')).toEqual([
			'None',
			'Hafenlaterne (German)',
			'Pocket compass'
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

test('a page shows each language with its name, and says where a text is missing', () =>
	Effect.gen(function* () {
		const { visit } = yield* opened;
		const page = yield* visit('/exhibits/compass');
		const valuesIn = (name: string) =>
			page.root
				.all(Locator.inside(HtmlLocator.role('region', { name }), Locator.tag('dd')))
				.map(Locator.textOf);
		const shown = ['Details', 'Teaser', 'Guide'].flatMap((name) => valuesIn(name).slice(0, 2));
		expect(shown).toEqual([
			'EnglishPocket compassGermanTaschenkompassFrenchMissing',
			'1',
			'-',
			'EnglishThe needle points north.GermanMissingFrenchMissing'
		]);
		expect(inLanguage(page, 'de')).toEqual(['Taschenkompass']);
		expect(inLanguage(page, 'en')).toEqual(
			expect.arrayContaining(['Pocket compass', 'The needle points north.'])
		);
	}).pipe(Effect.scoped, Effect.runPromise));
