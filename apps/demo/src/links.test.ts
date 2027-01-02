import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { beforeAll, expect, test, vi } from 'vitest';
import { button, surface } from './testing/app.ts';
import { openCrews } from './testing/crews.ts';

type Crews = Effect.Success<typeof openCrews>;
type Session = Effect.Success<ReturnType<Crews['open']>>;
type Target = Parameters<typeof Locator.inside>[1];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const HOUR = 3_600_000;
const START = Date.UTC(2027, 0, 6, 10);
const TIMES = { start: START, end: START + HOUR };

const inPanel = (target: Target) => Locator.inside(surface, target);
const within = (list: string, target: Target) =>
	Locator.inside(HtmlLocator.role('region', { name: list }), target);
const input = (name: string) => HtmlLocator.role('combobox', { name });
const toast = Locator.attr('data-slot', 'toast');
const question = Locator.inside(Locator.attr('data-slot', 'hanging'), Locator.tag('a'));

const textsOf = ({ root }: Session, target: Target) => root.all(target).map(Locator.textOf);
const offered = (session: Session) =>
	textsOf(session, HtmlLocator.role('option', { name: /^(?!New )/ }));
const headings = (session: Session) => textsOf(session, inPanel(HtmlLocator.role('heading')));
const menusIn = ({ root }: Session) =>
	root
		.all(HtmlLocator.role('button', { name: /^Actions for / }))
		.map((node) => ('attrs' in node ? node.attrs?.['aria-label'] : ''));
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);
const pick = Effect.fn(function* (session: Session, name: string, value: string) {
	yield* session.focus(input(name));
	yield* session.type(input(name), value);
	yield* session.press('Enter');
});

beforeAll(() => {
	vi.stubGlobal('document', {
		addEventListener: () => undefined,
		querySelector: () => null,
		getElementById: () => null
	});
	vi.stubGlobal('requestAnimationFrame', (draw: (at: number) => void) =>
		setTimeout(() => draw(0), 0)
	);
	return () => vi.unstubAllGlobals();
});

test('two kinds of links to one resource are told apart in the lists, buttons, panels and the question', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openCrews;
			yield* client.AddTour({ crew: ['ada'], zone: ['north', 'south'] });
			yield* client.AddShift({ crew: ['ada', 'ben'], zone: ['west'], ...TIMES });
			const session = yield* open('/crews/ada');
			for (const [list, add] of [
				['Tours', 'Add tours'],
				['Shifts', 'Add shifts']
			] as const) {
				yield* press(session, within(list, button(add)));
				expect(headings(session)).toEqual([`${add} to Ada`]);
				yield* press(session, button('Cancel'));
			}
			yield* press(session, button('Archive'));
			expect(textsOf(session, question)).toEqual([
				'2 tours link this crew with zones (opens in a new tab)',
				'1 shift links it with a zone (opens in a new tab)'
			]);
			const other = yield* open('/crews/ben');
			yield* press(other, button('Archive'));
			expect(textsOf(other, question)).toEqual([
				'No tour links this crew with a zone (opens in a new tab)',
				'1 shift links it with a zone (opens in a new tab)'
			]);
			const zone = yield* open('/zones/west');
			yield* zone.expect(within('Tours', button('Add tours'))).toExist();
		})
	));

test('the choice for a link inside one resource leaves out the record of the page', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openCrews;
			const session = yield* open('/zones/north');
			yield* press(session, button('Add neighbours'));
			yield* press(session, input('Neighbour'));
			expect(offered(session)).toEqual(['South', 'West']);
		})
	));

test('a row that was read before the save has the names of both records', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openCrews;
			yield* client.AddBorder({ zone: ['north'], neighbour: ['west'] });
			const session = yield* open('/zones/north');
			yield* press(session, button('Add neighbours'));
			yield* pick(session, 'Neighbour', 'south');
			yield* press(session, button('Add 1 neighbour'));
			expect(menusIn(session).toSorted()).toEqual([
				'Actions for South, North',
				'Actions for West, North'
			]);
		})
	));

test('a link from the calendar is announced by its records, and a linked one has its mark', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openCrews;
			yield* client.AddShift({ crew: ['ada'], zone: ['west'], ...TIMES });
			const session = yield* open('/shifts/calendar');
			yield* press(session, button('New shift'));
			yield* pick(session, 'Crew', 'ada');
			yield* press(session, input('Zone'));
			expect(offered(session)).toEqual(['North', 'South', 'WestLinked already']);
			yield* pick(session, 'Zone', 'south');
			yield* press(session, button('Add 1 shift'));
			expect(textsOf(session, toast)).toEqual([expect.stringMatching(/^1 shift added/)]);
		})
	));
