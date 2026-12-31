import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: set.repairs.map((repair) => ({ ...repair, title: `${repair.title} ${repair.id}` }))
};
const gone = few.repairs.filter(({ archived }) => archived);
const [target, other] = gone as [(typeof gone)[number], (typeof gone)[number]];
const isGone = new Set(set.parts.flatMap(({ id, archived }) => (archived ? [id] : [])));
const active = few.repairs.length - gone.length;

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));
const shown = (text: string) => Locator.text(text);
const message = Locator.attr('data-slot', 'toast');
const badge = Locator.attr('data-slot', 'badge');
const item = (name: string) => HtmlLocator.role('menuitem', { name });
const close = Locator.and(button('Close'), shown('Close'));

type Session = Effect.Success<ReturnType<typeof visit>>;

const opened = Effect.fn(function* (url: string, path: string) {
	const session = yield* visit(url, { url: path });
	yield* session.answered;
	return session;
});
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);
const itemsIn = (session: Session) =>
	session.root.all(HtmlLocator.role('menuitem')).map(Locator.textOf);
const pageOf = ({ id }: { readonly id: string }) => `/repairs/${id}`;

test('Restore on the page of an archived repair runs without a question and gives Edit back', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opened(url, pageOf(target));
			yield* session.expect(badge).toHaveText('Archived');
			yield* session.expect(button('Edit')).toBeAbsent();
			yield* session.hold(['RestoreRepair']);
			yield* session.click(button('Restore'));
			yield* session.settled;
			yield* session.expect(surface).toBeAbsent();
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
			yield* session.expect(badge).toBeAbsent();
			yield* session.expect(button('Restore')).toBeAbsent();
			yield* session.expect(button('Edit')).toExist();
			yield* session.expect(button('Archive')).toExist();
			yield* session.expect(shown('Restored')).toExist();
			const found = yield* client.RepairDetails({ id: target.id });
			expect(found?.record).toEqual({
				...target,
				revision: target.revision + 1,
				archived: false,
				createdAt: expect.any(Number),
				changedAt: found?.history[0]?.at
			});
		})
	));

test('the menu of a row restores an archived repair, and its row leaves the archived ones', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const session = yield* opened(url, '/repairs?archived=true');
			yield* session.click(button(`Actions for ${target.title}`));
			expect(itemsIn(session).filter((name) => !name.startsWith('Only '))).toEqual(['Restore']);
			yield* press(session, item('Restore'));
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
			yield* session.expect(shown(`${gone.length - 1} repairs`)).toExist();
			expect(session.rows().filter((row) => row.includes(target.title))).toEqual([]);
			yield* press(session, HtmlLocator.role('link', { name: `Active ${active + 1}` }));
			yield* session.expect(shown(`${active + 1} repairs`)).toExist();
		})
	));

test('a selection offers Restore where archived repairs are shown, and it starts at once', () =>
	run(
		Effect.gen(function* () {
			const { url } = yield* startDemo(few);
			const picked = Effect.fn(function* (path: string, count: number) {
				const session = yield* opened(url, path);
				yield* press(session, HtmlLocator.role('checkbox', { name: 'Select all rows' }));
				yield* session.click(button(`Actions for ${count} selected repairs`));
				return session;
			});
			expect(itemsIn(yield* picked('/repairs', active))).toEqual([
				`Plan ${active} repairs`,
				`Archive ${active} repairs`
			]);
			const both = few.repairs.length;
			expect(itemsIn(yield* picked('/repairs?archived=true&archived=false', both))).toEqual([
				`Plan ${both} repairs`,
				`Archive ${both} repairs`,
				`Restore ${both} repairs`
			]);
			const session = yield* picked('/repairs?archived=true', gone.length);
			expect(itemsIn(session)).toEqual([`Restore ${gone.length} repairs`]);
			yield* press(session, item(`Restore ${gone.length} repairs`));
			yield* session.expect(surface).toBeAbsent();
			expect(session.inputs('RestoreRepairOnMany')).toHaveLength(1);
			const leftOut = gone.filter(({ partIds }) => partIds.some((id) => isGone.has(id)));
			expect(leftOut).toHaveLength(1);
			const names = () =>
				session.rows().filter((row) => gone.some(({ title }) => row.includes(title)));
			for (let left = 40; left > 0 && names().length > 1; left -= 1) {
				yield* Effect.sleep('250 millis');
				yield* session.wait('2 seconds');
				yield* session.answered;
			}
			expect(names()).toEqual([expect.stringContaining(leftOut[0]?.title ?? '')]);
			yield* session.expect(shown('1 of 1 repairs selected')).toExist();
		})
	));

test('a repair with an archived part stays archived, and a dialog names the part and the way out', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const [id = ''] = target.partIds;
			const { name = '' } = set.parts.find((part) => part.id === id) ?? {};
			yield* client.ArchivePart({ id });
			const session = yield* opened(url, pageOf(target));
			yield* press(session, button('Restore'));
			yield* session.expect(surface).toExist();
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(
					`${target.title} is not restoredParts: ${name} is archived. Restore that one first.`
				);
			yield* press(session, close);
			yield* session.expect(surface).toBeAbsent();
			yield* client.RestorePart({ id });
			yield* press(session, button('Restore'));
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
		})
	));

test('of two people who restore the same repair, the second reads that it is back already', () =>
	run(
		Effect.gen(function* () {
			const { url, client } = yield* startDemo(few);
			const session = yield* opened(url, pageOf(other));
			yield* client.RestoreRepair({ id: other.id });
			yield* press(session, button('Restore'));
			yield* session
				.expect(HtmlLocator.role('alert'))
				.toHaveText(
					`${other.title} is already restoredThis repair is back already, so there is nothing to restore.`
				);
			yield* press(session, close);
			yield* session.expect(button('Edit')).toExist();
		})
	));

test('a restore without an answer says so, and sending it again restores the repair once', () =>
	run(
		Effect.gen(function* () {
			const { url, client, cut, restore } = yield* startDemo(few);
			const session = yield* opened(url, pageOf(target));
			yield* cut;
			yield* session.click(button('Restore'));
			yield* session.wait('1 second');
			yield* session.expect(surface).toBeAbsent();
			yield* session.wait('2 seconds');
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(Locator.inside(message, shown('No answer yet'))).toExist();
			for (let left = 10; left > 0; left -= 1) yield* session.wait('5 seconds');
			yield* session.expect(Locator.inside(message, shown('No answer from the server'))).toExist();
			yield* restore;
			yield* session.hold(['RestoreRepair']);
			yield* session.click(button('Try again'));
			yield* session.settled;
			yield* session.expect(Locator.inside(message, shown('No answer yet'))).toExist();
			yield* session.answered;
			yield* session.expect(shown(`${target.title} is restored`)).toExist();
			yield* session.expect(surface).toBeAbsent();
			const found = yield* client.RepairDetails({ id: target.id });
			expect(found?.record.revision).toBe(target.revision + 1);
		})
	));
