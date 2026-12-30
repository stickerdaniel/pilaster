import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, visit } from '../testing/app.ts';
import { input, within } from '../testing/forms.ts';
import { startDemo } from '../testing/server.ts';

const DAY = 24 * 3_600_000;
const [OFFICE, RECEPTION] = ['1', '10'];
const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const [first] = set.repairs as [(typeof set.repairs)[number]];
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: ['Lamp', 'Door', 'Sink'].map((title, index) => ({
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

const opens = Effect.fn(function* (person: string, url: string) {
	const demo = yield* startDemo(few);
	const pulses: string[] = [];
	const asked: string[] = [];
	const session = yield* visit(demo.url, {
		person,
		url,
		changed: {
			asked: (body) => {
				if (body.includes('"PilasterPulse"')) asked.push(body);
				return body;
			},
			answered: (body, tag) => {
				if (tag === 'PilasterPulse') pulses.push(body);
				return body;
			}
		}
	});
	yield* session.answered;
	const countsAsked = () => asked.splice(0).filter((body) => body.includes('"waiting":true'));
	return { demo, session, pulses, countsAsked };
});
type Session = Effect.Success<ReturnType<typeof opens>>['session'];

const lensIn = (session: Session) =>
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

test('a repair that another person closes leaves the number within 30 seconds', () =>
	run(
		Effect.gen(function* () {
			const { demo, session } = yield* opens(OFFICE, '/repairs');
			expect(lensIn(session)).toEqual(['Overdue 3 waiting']);
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* session.wait('30 seconds');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
		})
	));

test.each([
	['after they open a record', (session: Session) => session.follow('/repairs/door')],
	[
		'after they come back to the tab',
		(session: Session) => Effect.andThen(session.setVisible(false), session.setVisible(true))
	]
])('a number is new %s', (_, act) =>
	run(
		Effect.gen(function* () {
			const { demo, session } = yield* opens(OFFICE, '/repairs');
			yield* session.wait('20 seconds');
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			yield* act(session);
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
		})
	)
);

test('a repair of their own leaves the number after a second', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(OFFICE, '/repairs');
			yield* press(session, button('Actions for Lamp'));
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Archive' }));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
		})
	));

test('a repair whose archiving they take back is in the number again', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(OFFICE, '/repairs');
			yield* press(session, button('Actions for Lamp'));
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Archive' }));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
			yield* press(session, button('Undo'));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 3 waiting']);
		})
	));

test('a repair whose due date they take back is in the number again', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(OFFICE, '/repairs/lamp/edit');
			yield* session.type(input('Due on (optional)'), '2099-01-04');
			yield* press(session, within(button('Save')));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
			yield* press(session, button('Undo'));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(lensIn(session)).toEqual(['Overdue 3 waiting']);
		})
	));

test('a save in a list without a number asks for the numbers once', () =>
	run(
		Effect.gen(function* () {
			const { demo, session, countsAsked } = yield* opens(OFFICE, '/parts');
			const [part] = session.root
				.all(HtmlLocator.role('button', { name: /^Actions for / }))
				.map((node) => ('attrs' in node ? String(node.attrs?.['aria-label']) : ''));
			yield* demo.client.ArchiveRepair({ id: 'lamp' });
			countsAsked();
			yield* press(session, button(part ?? ''));
			yield* press(session, HtmlLocator.role('menuitem', { name: 'Archive' }));
			yield* session.wait('1 second');
			yield* session.answered;
			expect(countsAsked()).toHaveLength(1);
			expect(lensIn(session)).toEqual(['Overdue 2 waiting']);
		})
	));

test('a person who leaves a form asks for the numbers once', () =>
	run(
		Effect.gen(function* () {
			const { session, countsAsked } = yield* opens(OFFICE, '/repairs/door/edit');
			yield* session.wait('20 seconds');
			yield* session.answered;
			countsAsked();
			yield* session.follow('/rooms');
			yield* session.answered;
			expect(countsAsked()).toHaveLength(1);
		})
	));

test('no answer tells a person without the right to a lens its name or its number', () =>
	run(
		Effect.gen(function* () {
			const office = yield* opens(OFFICE, '/repairs');
			expect(office.pulses.join()).toMatch(/"lens":"Overdue","count":3/);
			const { session, pulses } = yield* opens(RECEPTION, '/repairs');
			yield* session.wait('30 seconds');
			yield* session.answered;
			expect(pulses.join()).toContain('"waiting":[');
			expect(pulses.join()).not.toContain('Overdue');
			expect(lensIn(session)).toEqual([]);
		})
	));
