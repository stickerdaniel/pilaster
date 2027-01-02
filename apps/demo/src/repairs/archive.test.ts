import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const repairs = set.repairs.map((repair) => ({
	...repair,
	title: `${repair.title} ${repair.id}`
}));
const few = { ...set, repairs, quotes: [], bookings: set.bookings.slice(0, 8) };
const RECEPTION = '10';
const LIMITED = 'internal=false&description=the';
const isLimited = ({ internal, description }: (typeof set.repairs)[number]) =>
	!internal && description.toLowerCase().includes('the');
const active = repairs.filter(({ archived }) => !archived);
const gone = repairs.filter(({ archived }) => archived);
const [target, second] = active as [(typeof active)[number], (typeof active)[number]];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Session = Effect.Success<ReturnType<typeof visit>>;

const shown = (text: string) => Locator.text(text, { exact: false });
const both = HtmlLocator.role('navigation', { name: 'Repairs' });
const way = (name: string) =>
	Locator.inside(both, HtmlLocator.role('link', { name: new RegExp(`^${name}`) }));
const waysIn = (session: Session) =>
	session.root.all(Locator.inside(both, HtmlLocator.role('link'))).map(Locator.textOf);
const current = Locator.inside(both, Locator.attr('aria-current', 'page'));
const undo = button('Undo');
const badge = Locator.attr('data-slot', 'badge');
const item = (name: string) => HtmlLocator.role('menuitem', { name });

const opened = Effect.fn(function* (url: string, path: string, person = '1') {
	const session = yield* visit(url, { url: path, person });
	yield* session.answered;
	return session;
});
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const archive = Effect.fn(function* (session: Session, { title }: { readonly title: string }) {
	yield* session.click(button(`Actions for ${title}`));
	yield* press(session, item('Archive'));
});
interface Keys {
	readonly ctrl?: boolean;
	readonly meta?: boolean;
	readonly shift?: boolean;
}
const pressZ = ({ play }: Session, keys: Keys) => play.press('z', { code: 'KeyZ', ...keys });
const undoKeys = (session: Session, keys: Keys) =>
	Effect.andThen(pressZ(session, keys), session.answered);
const ignoredKeys = (session: Session, keys: Keys) =>
	Effect.andThen(pressZ(session, keys), session.play.expectIgnored());

test('the links name the open list and count both, with the search and the filters of the list', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			expect(waysIn(session)).toEqual([`Active ${active.length}`, `Archived ${gone.length}`]);
			yield* session.expect(current).toHaveText(`Active ${active.length}`);

			yield* session.follow(`/repairs?${LIMITED}`);
			yield* session.answered;
			const [limited, old] = [active.filter(isLimited), gone.filter(isLimited)];
			expect(limited.length).toBeLessThan(active.length);
			expect(old.length).toBeLessThan(gone.length);
			expect(waysIn(session)).toEqual([`Active ${limited.length}`, `Archived ${old.length}`]);

			yield* session
				.expect(way('Archived'))
				.toHaveAttribute('href', `/repairs?${LIMITED}&archived=true`);
			yield* press(session, way('Archived'));
			expect(session.history.current().url).toBe(`/repairs?${LIMITED}&archived=true`);
			yield* session.expect(current).toHaveText(`Archived ${old.length}`);
			expect(session.rows()).toHaveLength(old.length);
			yield* press(session, way('Active'));
			expect(session.history.current().url).toBe(`/repairs?${LIMITED}`);

			const guest = yield* opened(url, '/repairs', RECEPTION);
			expect(waysIn(guest)).toEqual(
				[active, gone].map(
					(side, index) =>
						`${index === 0 ? 'Active' : 'Archived'} ${side.filter(({ internal }) => !internal).length}`
				)
			);
		})
	));

test('the first page waits for its own count alone, and the other link has its number after it', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/rooms');
			yield* session.hold(['RepairPage']);
			yield* session.follow('/repairs?internal=false');
			yield* session.progressed;
			expect(session.inputs('RepairCount').map((input) => input['filters'])).toEqual([
				{ internal: [false] }
			]);
			yield* session.answered;
			expect(session.inputs('RepairCount')).toEqual([
				expect.objectContaining({ filters: { internal: [false], archived: [true] } })
			]);
		})
	));

test('a count that the server refuses leaves its link without a number, and the list stays', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* visit(url, {
				url: '/repairs?internal=false',
				renamed: { RepairCount: 'NobodyKnows' }
			});
			yield* session.answered;
			expect(waysIn(session)).toEqual(['Active', 'Archived']);
			expect(session.rows()).toHaveLength(25);
		})
	));

test('the archived ones stand by the day of the archive, the last one first, with day and person', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			yield* client.ArchiveRepair({ id: second.id });
			const { commits } = yield* client.ArchiveRepair({ id: target.id });
			yield* client.RepairDetails({ id: target.id }, { atLeast: commits });
			const session = yield* opened(url, '/repairs?archived=true');
			const headers = () => session.root.all(HtmlLocator.role('columnheader')).map(Locator.textOf);
			expect(headers().slice(1, 3)).toEqual(['Title', 'Archived']);
			expect(session.rows().slice(0, 2)).toEqual([
				expect.stringMatching(new RegExp(`^${target.title}[A-Z][a-z]{2} \\d+Arlo Ashdown`)),
				expect.stringMatching(new RegExp(`^${second.title}[A-Z][a-z]{2} \\d+Arlo Ashdown`))
			]);
			yield* press(session, button('Archived'));
			expect(session.history.current().url).toBe('/repairs?archived=true&sort=archivedAt.asc');
			expect(session.rows()[0]).not.toMatch(new RegExp(`^${target.title}[A-Z]`));
			yield* press(session, way('Active'));
			expect(session.history.current().url).toBe('/repairs');
			expect(headers()).not.toContain('Archived');
		})
	));

test('archiving from a row runs on the click, and Undo brings the repair back with all its values', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			yield* archive(session, target);
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown(`${target.title} archived`)).toExist();
			expect(session.rows().filter((row) => row.includes(target.title))).toEqual([]);
			expect(waysIn(session)).toEqual([
				`Active ${active.length - 1}`,
				`Archived ${gone.length + 1}`
			]);
			yield* press(session, undo);
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
			yield* session.expect(undo).toBeAbsent();
			expect(waysIn(session)).toEqual([`Active ${active.length}`, `Archived ${gone.length}`]);
			const found = yield* client.RepairDetails({ id: target.id });
			expect(found?.record).toEqual({
				...target,
				revision: target.revision + 2,
				createdAt: expect.any(Number),
				changedAt: found?.history[0]?.at
			});
			expect(found?.history.slice(0, 2).map(({ title, person }) => [title, person])).toEqual([
				['Restored', expect.any(String)],
				['Archived', expect.any(String)]
			]);
		})
	));

test.each([
	['Ctrl Z', { ctrl: true }],
	['Cmd Z', { meta: true }]
])('%s takes back the last archive first, and types in a field as usual', (_, keys) =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			yield* archive(session, target);
			yield* archive(session, second);
			yield* session.focus(HtmlLocator.label('Search active repairs'));
			yield* ignoredKeys(session, keys);
			yield* session.expect(shown(`${second.title} is restored`)).toBeAbsent();
			yield* session.focus(button('New repair'));
			yield* ignoredKeys(session, { ...keys, shift: true });
			yield* session.expect(shown(`${second.title} is restored`)).toBeAbsent();
			yield* undoKeys(session, keys);
			yield* session.expect(shown(`${second.title} is restored`)).toExist();
			yield* session.expect(shown(`${target.title} is restored`)).toBeAbsent();
			yield* undoKeys(session, keys);
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
			expect(waysIn(session)[0]).toBe(`Active ${active.length}`);
		})
	)
);

test('Undo is still there after 9 seconds', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, `/repairs/${target.id}`);
			yield* press(session, button('Archive'));
			for (const wait of ['5 seconds', '2 seconds', '2 seconds'] as const)
				yield* session.wait(wait);
			yield* press(session, undo);
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
		})
	));

test('an Undo that somebody else was faster with says that the repair is back', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs');
			yield* archive(session, target);
			yield* client.RestoreRepair({ id: target.id });
			yield* press(session, undo);
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(new RegExp(`^${target.title} is already restored`));
		})
	));

test('the page of an archived repair says who archived it and when, and leads back to both lists', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, `/repairs/${target.id}`);
			const path = () =>
				session.root
					.all(
						Locator.inside(
							HtmlLocator.role('navigation', { name: 'Breadcrumb' }),
							HtmlLocator.role('link')
						)
					)
					.map((node) => [
						Locator.textOf(node),
						'attrs' in node ? node.attrs?.['href'] : undefined
					]);
			expect(path()).toContainEqual(['Repairs', '/repairs']);
			expect(path()).not.toContainEqual(['Archived', '/repairs?archived=true']);
			yield* press(session, button('Archive'));
			yield* session.expect(badge).toHaveText('Archived');
			yield* session
				.expect(Locator.attr('data-slot', 'alert-title'))
				.toHaveText(/^Archived by .+ on \w+ \d+, \d{4}$/);
			yield* session.expect(shown('It is read-only. Restore it to use it again.')).toExist();
			expect(path().slice(-2)).toEqual([
				['Repairs', '/repairs'],
				['Archived', '/repairs?archived=true']
			]);
			yield* session.follow('/repairs?archived=true');
			yield* session.answered;
			expect(path().slice(-1)).toEqual([['Repairs', '/repairs']]);
		})
	));

test('an address with both kinds opens neither list, and a button leads back to the active ones', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs?archived=true&archived=false');
			yield* session.expect(shown(`${set.repairs.length} repairs`)).toExist();
			yield* session.expect(current).toBeAbsent();
			yield* press(session, button('Remove the filter Active and archived'));
			expect(session.history.current().url).toBe('/repairs');
			yield* session.expect(current).toHaveText(`Active ${active.length}`);
		})
	));
