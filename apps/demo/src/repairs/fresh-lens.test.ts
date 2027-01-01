import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, surface, visit } from '../testing/app.ts';
import { input, within } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';

const DAY = 24 * 3_600_000;
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const NAMES = ['Lamp', 'Door', 'Sink'];
const few = {
	...set,
	quotes: [],
	bookings: set.bookings.slice(0, 8),
	repairs: NAMES.map((title, index) => ({
		...first,
		id: title.toLowerCase(),
		title,
		due: new Date(Date.now() + (index - 60) * DAY).toISOString().slice(0, 10),
		cost: 20,
		internal: false,
		archived: false,
		revision: 1
	}))
};

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const opens = Effect.gen(function* () {
	const demo = yield* startDemo(few);
	const asked: string[] = [];
	const session = yield* visit(demo.url, {
		url: '/overdue',
		changed: {
			asked: (body) => {
				if (body.includes('"PilasterPulse"')) asked.push(body);
				return body;
			}
		}
	});
	yield* session.answered;
	const round = Effect.andThen(session.wait('15 seconds'), session.answered);
	const countsAsked = () => asked.splice(0).filter((body) => body.includes('"waiting":true'));
	return { demo, session, round, countsAsked };
});
type Session = Effect.Success<typeof opens>['session'];

const namesIn = (session: Session) =>
	session.root
		.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')))
		.map(Locator.textOf)
		.filter((text) => NAMES.includes(text));
const inMenu = (session: Session) =>
	session.root
		.all(
			Locator.inside(
				HtmlLocator.role('navigation', { name: 'Menu' }),
				HtmlLocator.role('link', { name: /^Overdue/ })
			)
		)
		.map((node) => Locator.textOf(node).replace(/\s+/g, ' ').trim());
const press = Effect.fn(function* (session: Session, target: Locator.Locator) {
	yield* session.click(target);
	yield* session.answered;
});
const boxOf = (name: string) => HtmlLocator.role('checkbox', { name: `Select ${name}` });

test('the work of another person appears in an open lens within 15 seconds', () =>
	run(
		Effect.gen(function* () {
			const { demo, session, round } = yield* opens;
			expect(namesIn(session)).toEqual(NAMES);
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* round;
			expect(namesIn(session)).toEqual(['Door', 'Sink']);
		})
	));

test.each([
	['a ticked row', boxOf('Sink'), Locator.text('1 of 3 repairs selected')],
	['an open menu', button('Actions for Sink'), HtmlLocator.role('menu')]
])('%s holds the rows, and the round after it brings the new ones', (_, target, shown) =>
	run(
		Effect.gen(function* () {
			const { demo, session, round } = yield* opens;
			yield* press(session, target);
			yield* session.expect(shown).toExist();
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* round;
			yield* round;
			expect(namesIn(session)).toEqual(NAMES);
			yield* press(session, target);
			expect(namesIn(session)).toEqual(NAMES);
			yield* round;
			expect(namesIn(session)).toEqual(['Door', 'Sink']);
		})
	)
);

test('the number of the list stands still with its rows, and the number in the menu goes on', () =>
	run(
		Effect.gen(function* () {
			const { demo, session, round } = yield* opens;
			yield* press(session, boxOf('Sink'));
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* round;
			yield* round;
			yield* session.expect(Locator.text('1 of 3 repairs selected')).toExist();
			expect(inMenu(session)).toEqual(['Overdue 2 waiting']);
			yield* press(session, boxOf('Sink'));
			yield* round;
			yield* session.expect(Locator.text('2 repairs')).toExist();
		})
	));

test('the number in the menu follows the open lens with one request', () =>
	run(
		Effect.gen(function* () {
			const { demo, session, round, countsAsked } = yield* opens;
			countsAsked();
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* round;
			yield* session.wait('1 second');
			yield* session.answered;
			yield* session.expect(Locator.text('2 repairs')).toExist();
			expect(inMenu(session)).toEqual(['Overdue 2 waiting']);
			expect(countsAsked()).toHaveLength(1);
			yield* round;
			expect(countsAsked()).toEqual([]);
		})
	));

test('a change of their own arrives at once, also beside a ticked row', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens;
			yield* press(session, boxOf('Sink'));
			yield* press(session, button('Actions for Lamp'));
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Plan repair' }));
			yield* session.type(
				HtmlLocator.label('Due on'),
				new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10)
			);
			yield* press(
				session,
				Locator.inside(HtmlLocator.role('dialog'), HtmlLocator.role('button', { name: /^Plan/ }))
			);
			yield* session.wait('1 second');
			yield* session.answered;
			expect(namesIn(session)).toEqual(['Door', 'Sink']);
		})
	));

const savesALaterDay = Effect.fn(function* (session: Session) {
	yield* press(session, button('Actions for Lamp'));
	yield* press(session, HtmlLocator.role('menuitem', { name: 'Edit' }));
	yield* session.type(input('Due on (optional)'), '2099-01-04');
	yield* press(session, within(button('Save')));
	yield* session.expect(surface).toBeAbsent();
});
test.each([
	['Undo', (session: Session) => session.click(button('Undo'))],
	['Ctrl Z', (session: Session) => session.press('z', { code: 'KeyZ', ctrl: true })]
])('beside a ticked row, a person takes back a save with %s and sees it at once', (_, takeBack) =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens;
			yield* press(session, boxOf('Sink'));
			yield* savesALaterDay(session);
			yield* session.wait('1 second');
			yield* session.answered;
			expect(namesIn(session)).toEqual(['Door', 'Sink']);
			yield* session.expect(Locator.text('1 of 2 repairs selected')).toExist();
			yield* takeBack(session);
			yield* session.answered;
			yield* session.wait('1 second');
			yield* session.answered;
			expect(namesIn(session)).toEqual(NAMES);
			yield* session.expect(Locator.text('1 of 3 repairs selected')).toExist();
		})
	)
);

test('a hidden tab asks for no row, and asks once when it comes back', () =>
	run(
		Effect.gen(function* () {
			const { session, round } = yield* opens;
			yield* session.setVisible(false);
			yield* session.answered;
			session.inputs('RepairPage');
			for (let left = 4; left > 0; left -= 1) yield* round;
			expect(session.inputs('RepairPage')).toEqual([]);
			yield* session.setVisible(true);
			yield* session.answered;
			expect(session.inputs('RepairPage')).toHaveLength(1);
		})
	));
