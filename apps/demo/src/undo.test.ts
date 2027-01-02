import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RecordStore } from '#repo/source-domain';
import { startPostgres } from '#repo/source-domain/testing/postgres';
import { personWith } from './ChoosePerson.ts';
import { generateFixtures } from './fixtures.ts';
import { button, surface, visit } from './testing/app.ts';
import { input, picker, within } from './testing/forms.ts';
import { startDemo } from './testing/server.ts';
import { HINGE, LASTING, openStall, PAINTED, PEOPLE, type Role } from './testing/stall.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Stall = Effect.Success<ReturnType<typeof openStall>>;

const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);
const inToast = (name: string) => Locator.inside(toast, HtmlLocator.role('button', { name }));
const undo = inToast('Undo');

const open = Effect.fn(function* (
	{ views }: Stall,
	url = '/goods/hinge/edit',
	role: Role = 'office',
	options: { readonly signedIn?: Map<string, string> } = {}
) {
	const session = yield* visit('', {
		url,
		person: PEOPLE[role].id,
		views,
		measured: true,
		...options
	});
	yield* session.answered;
	const click = (at: Locator.Locator) => Effect.andThen(session.click(at), session.answered);
	const undoKeys = session.press('z', { code: 'KeyZ', ctrl: true });
	return { ...session, press: click, undoKeys, save: () => click(within(button('Save'))) };
});

const valuesOf = ({ found }: Stall) => Effect.map(found(), ({ record }) => record);
const lengthOf = ({ found }: Stall) => Effect.map(found(), ({ history }) => history.length);

const saved = Effect.fn(function* (
	stall: Stall,
	typed: Readonly<Record<string, string>> = { Price: '12' }
) {
	const session = yield* open(stall);
	for (const [label, draft] of Object.entries(typed)) yield* session.type(input(label), draft);
	yield* session.save();
	yield* session.expect(surface).toBeAbsent();
	return session;
});

let scope: Scope.Closeable;
let database: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	scope = await Effect.runPromise(Scope.make());
	database = await Effect.runPromise(Scope.provide(startPostgres, scope));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() =>
		Effect.map(database.emptyDatabase, ({ store }) => Layer.orDie(store))
	)
};

describe.each(['memory', 'Postgres'] as const)('a person takes back a save in %s', (kind) => {
	const start = Effect.flatMap(STORES[kind], openStall);

	test('and nothing else happened', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* session.expect(toast).toHaveText(/^Hinge saved/);
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText('Price is 14 again');
				yield* session.expect(undo).toBeAbsent();
				expect(yield* valuesOf(stall)).toMatchObject(HINGE);
				expect(yield* lengthOf(stall)).toBe(3);
			})
		));

	test('and a change of another field by somebody else stays', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.change({ name: 'Big hinge' });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText('Price is 14 again');
				expect(yield* valuesOf(stall)).toMatchObject({ price: 14, name: 'Big hinge' });
			})
		));

	test('and a newer value of somebody else stays', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.change({ price: 13 });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText(/^Price stays 13Bea Birch changed it meanwhile\./);
				yield* session.expect(undo).toBeAbsent();
				yield* session.expect(inToast('Close')).toExist();
				expect(yield* valuesOf(stall)).toMatchObject({ price: 13 });
				expect(yield* lengthOf(stall)).toBe(3);
				const { record, history } = yield* stall.found();
				expect(history[0]).toMatchObject({ person: 'Bea Birch', at: record.changedAt });
			})
		));

	test('and an equal value of somebody else counts as taken back', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.change({ price: 14 });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText('Price is 14 again');
				expect(yield* lengthOf(stall)).toBe(3);
			})
		));

	test('and what an action set meanwhile stays', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				const { commits } = yield* stall.clients.reception.PutOnSale({ id: 'hinge' });
				yield* stall.found({ atLeast: commits });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText('Price is 14 again');
				expect(yield* valuesOf(stall)).toMatchObject({ price: 14, status: 'on' });
			})
		));

	test('and reads that the save closed its own field', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall, { Price: '2000' });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText(/^The change staysPrice is closed to you now\./);
				expect(yield* valuesOf(stall)).toMatchObject({ price: 2000 });
			})
		));

	test('and reads that the former maker is archived', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* open(stall);
				yield* session.click(picker('Maker'));
				yield* session.press(HtmlLocator.role('option', { name: 'Brio' }));
				yield* session.save();
				const { commits } = yield* stall.client.ArchiveMaker({ id: 'acme' });
				yield* stall.client.MakerDetails({ id: 'acme' }, { atLeast: commits });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText(/^Maker stays BrioACME can no longer be chosen\./);
				expect(yield* valuesOf(stall)).toMatchObject({ makerId: 'brio' });
			})
		));

	test('and reads why a check refuses the former value', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall, { Price: '30' });
				yield* stall.change({ amount: 200 });
				yield* session.press(undo);
				yield* session
					.expect(toast)
					.toHaveText(/^The change staysA large amount costs at least 20\./);
				expect(yield* valuesOf(stall)).toMatchObject({ price: 30, amount: 200 });
			})
		));

	test('and reads who archived the record', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				const { commits } = yield* stall.clients.reception.ArchiveGood({ id: 'hinge' });
				yield* stall.found({ atLeast: commits });
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText(/^The change staysBea Birch archived it\./);
				expect(yield* valuesOf(stall)).toMatchObject({ price: 12, archived: true });
			})
		));

	test('and has lost the right meanwhile', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.rank('office', 'caretaker');
				yield* session.press(undo);
				yield* session
					.expect(toast)
					.toHaveText(/^The change staysYou can no longer change this good\./);
			})
		));

	test('and the answer is lost, so it goes out again and counts once', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.loseAnswers(1);
				yield* session.click(undo);
				yield* session.wait('2 seconds');
				yield* session.expect(toast).toHaveText(/^No answer yet/);
				yield* session.wait('5 seconds');
				yield* session.wait('1 second');
				yield* session.answered;
				yield* session.expect(toast).toHaveText('Price is 14 again');
				const [save, ...undos] = stall.sent;
				expect(undos).toHaveLength(2);
				expect(new Set(undos).size).toBe(1);
				expect(undos).not.toContain(save);
				expect(yield* lengthOf(stall)).toBe(3);
			})
		));

	test('and no answer comes at all, so the person sends it again and it counts once', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const session = yield* saved(stall);
				yield* stall.loseAnswers(4);
				yield* session.click(undo);
				yield* session.wait('1 minute');
				yield* session.answered;
				yield* session.expect(toast).toHaveText(/^No answer from the server/);
				yield* session.press(inToast('Try again'));
				yield* session.expect(toast).toHaveText('Price is 14 again');
				const [, ...undos] = stall.sent;
				expect(undos).toHaveLength(5);
				expect(new Set(undos).size).toBe(1);
				expect(yield* lengthOf(stall)).toBe(3);
			})
		));

	test('and a save that goes out again tells its own change, never a later one', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* start;
				const save = stall.client.UpdateGood(
					{ id: 'hinge', revision: 1, changes: { price: 12 } },
					{ commandId: 'again' }
				);
				const { reply } = yield* save;
				yield* stall.change({ amount: 9 });
				expect((yield* save).reply).toEqual(reply);
				expect(reply).toEqual({ record: { id: 'hinge', revision: 2 }, changed: ['price'] });
			})
		));
});

test('a former name comes back, and an equal price of somebody else stays', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* session.type(input('Name'), 'Big hinge');
			yield* session.type(input('Price'), '12');
			yield* stall.change({ price: 12 });
			yield* session.save();
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('Name is Hinge again');
			expect(yield* valuesOf(stall)).toMatchObject({ name: 'Hinge', price: 12 });
		})
	));

test('a value that a person set over the one of somebody else goes back to that one', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* session.type(input('Price'), '12');
			yield* stall.change({ price: 13 });
			yield* session.save();
			yield* session.expect(surface).toExist();
			yield* session.save();
			yield* session.expect(surface).toBeAbsent();
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('Price is 13 again');
			expect(yield* valuesOf(stall)).toMatchObject({ price: 13 });
		})
	));

const pick = (session: Effect.Success<ReturnType<typeof open>>, names: readonly string[]) =>
	Effect.andThen(
		session.click(picker('Beside (optional)')),
		Effect.forEach(names, (name) => session.press(HtmlLocator.role('option', { name })))
	);

describe.each([
	{
		who: 'added the same maker',
		picked: ['Brio', 'Zeta'],
		theirs: { added: ['zeta'], removed: [] },
		saved: ['acme', 'zeta', 'brio'],
		before: ['acme', 'zeta']
	},
	{
		who: 'removed the same maker',
		picked: ['ACME', 'Zeta'],
		theirs: { added: [], removed: ['acme'] },
		saved: ['zeta'],
		before: []
	}
])('a list that somebody else $who in meanwhile', ({ picked, theirs, saved, before }) => {
	test('goes back to their list', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* openStall();
				const session = yield* open(stall);
				yield* pick(session, picked);
				yield* stall.change({ besideIds: theirs });
				yield* session.save();
				yield* session.expect(surface).toExist();
				yield* session.save();
				yield* session.expect(surface).toBeAbsent();
				expect((yield* valuesOf(stall)).besideIds).toEqual(saved);
				yield* session.press(undo);
				yield* session.expect(toast).toHaveText('Beside: the former value is back');
				expect((yield* valuesOf(stall)).besideIds).toEqual(before);
			})
		));

	test('has no button while the page still reads the older one', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* openStall();
				const session = yield* open(stall);
				yield* pick(session, picked);
				yield* stall.fallBehind;
				yield* stall.change({ besideIds: theirs });
				yield* session.save();
				yield* session.expect(surface).toExist();
				yield* session.save();
				yield* session.expect(toast).toHaveText('Hinge saved');
				yield* session.expect(undo).toBeAbsent();
				expect((yield* valuesOf(stall)).besideIds).toEqual(saved);
			})
		));
});

describe('going back to an earlier list while somebody else adds a maker', () => {
	const bring = within(HtmlLocator.role('button', { name: /^Bring back/ }));
	const opened = Effect.gen(function* () {
		const stall = yield* openStall();
		yield* stall.change({ besideIds: { added: ['brio'], removed: [] } }, 'office');
		const session = yield* open(stall, '/goods/hinge');
		yield* session.press(HtmlLocator.role('button', { name: /^Go back to this/ }));
		return { stall, session };
	});
	const theirs = { besideIds: { added: ['zeta'], removed: [] } };

	test('and taking that back keeps their maker', () =>
		run(
			Effect.gen(function* () {
				const { stall, session } = yield* opened;
				yield* stall.change(theirs);
				yield* session.press(bring);
				yield* session.press(bring);
				yield* session.expect(surface).toBeAbsent();
				expect((yield* valuesOf(stall)).besideIds).toEqual(['acme', 'zeta']);
				yield* session.press(undo);
				expect((yield* valuesOf(stall)).besideIds).toEqual(['acme', 'zeta', 'brio']);
			})
		));

	test('has no button while the page still reads the older list', () =>
		run(
			Effect.gen(function* () {
				const { stall, session } = yield* opened;
				yield* stall.fallBehind;
				yield* stall.change(theirs);
				yield* session.press(bring);
				yield* session.press(bring);
				yield* session.expect(toast).toHaveText('Hinge saved');
				yield* session.expect(undo).toBeAbsent();
				expect((yield* valuesOf(stall)).besideIds).toEqual(['acme', 'zeta']);
			})
		));
});

test('a text that a person set over the one of somebody else goes back to that one', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* session.type(
				within(HtmlLocator.role('textbox', { name: /^About \(English/ })),
				'A wrong text'
			);
			yield* stall.change({ about: { en: 'A good hinge', de: 'Ein gutes Scharnier' } });
			yield* session.save();
			yield* session.expect(surface).toExist();
			yield* session.save();
			yield* session.press(undo);
			expect(yield* valuesOf(stall)).toMatchObject({
				about: { en: 'A good hinge', de: 'Ein gutes Scharnier' }
			});
		})
	));

test('a refused list names the maker that is archived since', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* pick(session, ['ACME']);
			yield* session.save();
			const { commits } = yield* stall.client.ArchiveMaker({ id: 'acme' });
			yield* stall.client.MakerDetails({ id: 'acme' }, { atLeast: commits });
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText(/ACME can no longer be chosen\./);
			expect((yield* valuesOf(stall)).besideIds).toEqual([]);
		})
	));

test('an open form keeps the keys, and the button still takes the save back', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.press(button('Edit'));
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(yield* valuesOf(stall)).toMatchObject({ price: 12 });
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('Price is 14 again');
		})
	));

test('all values of a save go back, or none', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall, { Price: '12', Amount: '7', Name: 'Big hinge' });
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('3 values of Hinge are back');
			expect(yield* valuesOf(stall)).toMatchObject(HINGE);
		})
	));

test('one conflict keeps every value of the save', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall, { Price: '12', Amount: '7' });
			yield* stall.change({ price: 13 });
			yield* session.press(undo);
			yield* session
				.expect(toast)
				.toHaveText(/^The change staysBea Birch changed Price meanwhile\./);
			expect(yield* valuesOf(stall)).toMatchObject({ price: 13, amount: 7 });
		})
	));

test('Ctrl Z does what the button does, and two quick presses send one command', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* Latch.close(stall.line);
			yield* session.undoKeys;
			yield* session.undoKeys;
			yield* Latch.open(stall.line);
			yield* session.answered;
			yield* session.expect(toast).toHaveText('Price is 14 again');
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(stall.sent).toHaveLength(2);
			expect(yield* lengthOf(stall)).toBe(3);
			expect(yield* valuesOf(stall)).toMatchObject({ price: 14 });
		})
	));

test('a message stays while its undo is under way', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.wait('5 seconds');
			yield* session.wait('2 seconds');
			yield* session.wait('2 seconds');
			yield* Latch.close(stall.line);
			yield* session.click(undo);
			yield* session.wait('1 second');
			yield* session.wait('300 millis');
			yield* session.expect(toast).toHaveText(/^Hinge saved/);
			yield* Latch.open(stall.line);
			yield* session.answered;
			yield* session.expect(toast).toHaveText('Price is 14 again');
		})
	));

test('a second save takes the place of the first', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.press(button('Edit'));
			yield* session.type(input('Amount'), '7');
			yield* session.save();
			yield* session.expect(undo).toHaveCount(1);
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('Amount is 5 again');
			expect(yield* valuesOf(stall)).toMatchObject({ price: 12, amount: 5 });
		})
	));

test('one language goes back, and the other keeps the change of somebody else', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* session.type(
				within(HtmlLocator.role('textbox', { name: /^About \(English/ })),
				'A wrong text'
			);
			yield* session.save();
			yield* stall.change({ about: { de: 'Ein gutes Scharnier' } });
			yield* session.press(undo);
			expect(yield* valuesOf(stall)).toMatchObject({
				about: { en: 'A plain hinge', de: 'Ein gutes Scharnier' }
			});
		})
	));

test('a field that lasts shows its sentence before the save, and the message has no button', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall);
			yield* session.expect(Locator.text(LASTING, { exact: false })).toBeAbsent();
			yield* session.type(input('Day'), '2027-02-01');
			yield* session.expect(surface).toHaveText(new RegExp(`Was 2027-01-04\\. ${LASTING}`));
			yield* session.save();
			yield* session.expect(toast).toHaveText(`Hinge saved${LASTING}`);
			yield* session.expect(undo).toBeAbsent();
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(yield* valuesOf(stall)).toMatchObject({ day: '2027-02-01' });
			yield* session.expect(HtmlLocator.role('button', { name: /^Go back to this/ })).toExist();
		})
	));

test('an update command of the project says its sentence, without a button', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall, '/signs/sign/edit');
			yield* session.type(input('Text'), 'Closed');
			yield* session.press(within(button('Write')));
			yield* session.expect(toast).toHaveText(`Open saved${PAINTED}`);
			yield* session.expect(undo).toBeAbsent();
		})
	));

test('an action with an opposite has the button, and the opposite has none', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall, '/goods/hinge');
			yield* session.press(button('Put on sale'));
			yield* session.press(within(button('Put on sale')));
			yield* session.expect(toast).toHaveText(/^Hinge put on sale/);
			expect(yield* valuesOf(stall)).toMatchObject({ status: 'on' });
			yield* session.press(undo);
			yield* session.expect(toast).toHaveText('Hinge taken off sale');
			yield* session.expect(undo).toBeAbsent();
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(yield* valuesOf(stall)).toMatchObject({ status: 'off' });
		})
	));

test('a person without the right of the opposite reads the message alone', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* open(stall, '/goods/hinge', 'reception');
			yield* session.press(button('Put on sale'));
			yield* session.press(within(button('Put on sale')));
			yield* session.expect(toast).toHaveText('Hinge put on sale');
			yield* session.expect(undo).toBeAbsent();
		})
	));

describe.each<{ role: Role; discount: number | null; hasUndo: boolean }>([
	{ role: 'office', discount: 4, hasUndo: false },
	{ role: 'office', discount: null, hasUndo: true },
	{ role: 'trainee', discount: 4, hasUndo: false },
	{ role: 'trainee', discount: null, hasUndo: false }
])('an action that empties a discount of $discount for $role', ({ role, discount, hasUndo }) => {
	test(hasUndo ? 'offers its opposite' : 'offers no way back that would lose it', () =>
		run(
			Effect.gen(function* () {
				const stall = yield* openStall();
				yield* stall.change({ status: 'on', discount }, 'office');
				const session = yield* open(stall, '/goods/hinge', role);
				yield* session.press(button('Take off sale'));
				yield* session.press(within(button('Take off sale')));
				yield* session.expect(toast).toHaveText(/^Hinge taken off sale/);
				expect(yield* valuesOf(stall)).toMatchObject({ status: 'off', discount: null });
				const offered = session.expect(undo);
				yield* hasUndo ? offered.toExist() : offered.toBeAbsent();
			})
		)
	);
});

test('the history brings back the discount that an action emptied', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			yield* stall.change({ status: 'on', discount: 4 }, 'office');
			const session = yield* open(stall, '/goods/hinge');
			yield* session.press(button('Take off sale'));
			yield* session.press(within(button('Take off sale')));
			expect(yield* valuesOf(stall)).toMatchObject({ status: 'off', discount: null });
			const back = HtmlLocator.role('button', { name: /^Go back to this/ });
			yield* session.press(
				Locator.make('the newest way back', (root) => back.all(root).slice(0, 1))
			);
			yield* session.press(within(HtmlLocator.role('button', { name: 'Bring back 2 values' })));
			yield* session.expect(surface).toBeAbsent();
			expect(yield* valuesOf(stall)).toMatchObject({ status: 'on', discount: 4 });
		})
	));

test('a refused undo leads to the record from another page', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.follow('/makers');
			yield* session.answered;
			yield* stall.change({ price: 13 });
			yield* session.expect(undo).toExist();
			yield* session.press(undo);
			yield* session.press(inToast('Open'));
			yield* session.expect(toast).toBeAbsent();
			expect(session.history.entries()[session.history.index()]).toBe('/goods/hinge');
		})
	));

test('the update tells which fields it changed and names no other', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const both = yield* stall.change({ price: 12, amount: 5 });
			expect(both).toEqual({ record: { id: 'hinge', revision: 2 }, changed: ['price'] });
			const same = yield* stall.change({ price: 12 });
			expect(same).toEqual({ record: null, changed: [] });
			const text = yield* stall.change({ about: { de: 'Neu' } });
			expect(text.changed).toEqual(['about.de']);
		})
	));

test('the next person at the same tab finds no message and nothing to take back', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.expect(undo).toExist();
			yield* session.follow('/sign-out');
			yield* session.answered;
			yield* session.expect(toast).toBeAbsent();
			yield* session.click(HtmlLocator.role('combobox', { name: 'Person' }));
			const { name } = personWith(PEOPLE.reception.id);
			yield* session.click(HtmlLocator.role('option', { name }));
			yield* session.press(button(`Sign in as ${name}`));
			yield* session.follow('/goods/hinge');
			yield* session.answered;
			yield* session.expect(HtmlLocator.role('heading', { name: 'Hinge' })).toExist();
			yield* session.expect(toast).toBeAbsent();
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(stall.sent).toHaveLength(1);
			expect(yield* valuesOf(stall)).toMatchObject({ price: 12 });
		})
	));

test('a message that nobody presses goes, and the change stays', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const session = yield* saved(stall);
			yield* session.wait('30 seconds');
			yield* session.expect(toast).toBeAbsent();
			yield* session.undoKeys;
			yield* session.play.expectIgnored();
			expect(stall.sent).toHaveLength(1);
			expect(yield* valuesOf(stall)).toMatchObject({ price: 12 });
		})
	));

test('a policy of the project runs once for the save and once for the undo', () =>
	run(
		Effect.gen(function* () {
			const stall = yield* openStall();
			const heard = (count: number) =>
				Effect.sleep('5 millis').pipe(
					Effect.repeat({ until: () => stall.news.length >= count }),
					Effect.timeout('5 seconds')
				);
			const session = yield* saved(stall);
			yield* heard(1);
			yield* session.press(undo);
			yield* heard(2);
			yield* stall.change({ price: 20 });
			yield* heard(3);
			expect(stall.news).toEqual([12, 14, 20]);
		})
	));

test('a server that does not tell what changed gives a message without a button', () =>
	run(
		Effect.gen(function* () {
			const { set } = yield* generateFixtures(Date.UTC(2027, 0, 4, 12), 1000);
			const repair = set.repairs.find(({ archived, internal }) => !archived && !internal);
			const { url } = yield* startDemo({ ...set, bookings: set.bookings.slice(0, 8) });
			const older: string[] = [];
			const answered = (body: string, tag: string) => {
				if (tag !== 'UpdateRepair') return body;
				older.push(body.replace(/,"changed":\[[^\]]*\]/, ''));
				return older.at(-1) ?? body;
			};
			const session = yield* visit(url, {
				url: `/repairs/${repair?.id}/edit`,
				changed: { answered }
			});
			yield* session.answered;
			yield* session.type(input('Title'), 'Another title');
			yield* session.click(within(button('Save')));
			yield* session.answered;
			yield* session.expect(surface).toBeAbsent();
			yield* session.expect(toast).toHaveText('Another title saved');
			yield* session.expect(undo).toBeAbsent();
			expect(older).toEqual([expect.not.stringContaining('changed')]);
		})
	));
