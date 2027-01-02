import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { beforeAll, expect, test, vi } from 'vitest';
import { button } from './testing/app.ts';
import { openCrews } from './testing/crews.ts';

type Crews = Effect.Success<typeof openCrews>;
type Session = Effect.Success<ReturnType<Crews['open']>>;
type Client = Crews['client'];
type Target = Parameters<typeof Locator.inside>[1];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const START = Date.UTC(2027, 0, 6, 10);
const TIMES = { start: START, end: START + 3_600_000 };

const history = HtmlLocator.role('region', { name: /^History/ });
const inHistory = (target: Target) => Locator.inside(history, target);
const linesIn = ({ root }: Session) =>
	root.all(inHistory(HtmlLocator.role('listitem'))).map((entry) => {
		const [, line = ''] = /Arlo Ashdown(.*?)[A-Z][a-z]{2} \d+, /.exec(Locator.textOf(entry)) ?? [];
		return line;
	});
const press = (session: Session, target: Target) =>
	Effect.andThen(session.click(target), session.answered);

type Linking = Effect.Effect<
	{
		readonly commits: NonNullable<
			NonNullable<Parameters<Client['PilasterLinkPast']>[1]>['atLeast']
		>;
	},
	unknown
>;
const linkedWith = (client: Client, id: string, linking: Linking) =>
	Effect.flatMap(linking, ({ commits }) =>
		client.PilasterLinkPast({ resource: 'Crews', id, after: null }, { atLeast: commits })
	);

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

test('the history of a record joins its own entries with those of its links and tells the kinds apart', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openCrews;
			yield* client.AddTour({ crew: ['ada'], zone: ['north'] });
			yield* linkedWith(client, 'ada', client.RemoveTour({ id: 'ada:north' }));
			yield* client.UpdateCrew({ id: 'ada', revision: 1, changes: { name: 'Ada B' } });
			yield* linkedWith(client, 'ada', client.AddBorder({ zone: ['north'], neighbour: ['west'] }));
			const session = yield* open('/crews/ada');
			expect(linesIn(session)).toEqual([
				'Name Ada →changed to Ada B',
				'Removed North (tour)',
				'Linked North (tour)',
				'Created'
			]);
			const tour = inHistory(HtmlLocator.role('link', { name: 'North' }));
			expect(session.root.all(tour).map((link) => 'attrs' in link && link.attrs?.['href'])).toEqual(
				['/tours/ada%3Anorth', '/tours/ada%3Anorth']
			);
			const back = inHistory(HtmlLocator.role('button', { name: /^Go back to this/ }));
			expect(session.root.all(back)).toHaveLength(1);
			const zone = yield* open('/zones/west');
			expect(linesIn(zone)).toEqual(['Linked North', 'Created']);
		})
	));

test('a link that a person makes on the page stands in its history at once', () =>
	run(
		Effect.gen(function* () {
			const { open } = yield* openCrews;
			const session = yield* open('/crews/ada');
			expect(linesIn(session)).toEqual(['Created']);
			yield* press(session, button('Add tours'));
			const zone = HtmlLocator.role('combobox', { name: 'Zone' });
			yield* session.focus(zone);
			yield* session.type(zone, 'south');
			yield* session.press('Enter');
			yield* press(session, button('Add 1 tour'));
			yield* session.answered;
			expect(linesIn(session)).toEqual(['Linked South (tour)', 'Created']);
		})
	));

test('a long history of two kinds of links comes in pages, and each entry stands in the order of time', () =>
	run(
		Effect.gen(function* () {
			const { client, open } = yield* openCrews;
			const ids = Array.from({ length: 30 }, (_, at) => `z${at}`);
			yield* Effect.forEach(ids, (id) => client.CreateZone({ id, name: id }));
			for (const [at, id] of ids.entries()) {
				yield* Effect.sleep('2 millis');
				const pair = { crew: ['ben'], zone: [id] };
				yield* linkedWith(
					client,
					'ben',
					at % 3 === 0 ? client.AddTour(pair) : client.AddShift({ ...pair, ...TIMES })
				);
				if (at === 2 || at === 20)
					yield* client.UpdateCrew({
						id: 'ben',
						revision: at === 2 ? 1 : 2,
						changes: { name: `Ben ${at}` }
					});
			}
			const linked = (from: number, to: number) =>
				Array.from({ length: from - to + 1 }, (_, back) => from - back).map(
					(at) => `Linked z${at} (${at % 3 === 0 ? 'tour' : 'shift'})`
				);
			const shown = (session: Session) => linesIn(session).map((line) => line.split('Start')[0]);
			const session = yield* open('/crews/ben');
			expect(shown(session)).toEqual(linked(29, 27));
			yield* press(session, button('Show more entries'));
			const first = [...linked(29, 21), 'Name Ben 2 →changed to Ben 20', ...linked(20, 5)];
			expect(shown(session)).toEqual(first);
			yield* press(session, button('Show earlier entries'));
			expect(shown(session)).toEqual([
				...first,
				...linked(4, 3),
				'Name Ben →changed to Ben 2',
				...linked(2, 0),
				'Created'
			]);
			yield* session.expect(button('Show earlier entries')).toBeAbsent();
			yield* press(session, button('Show fewer entries'));
			expect(shown(session)).toEqual(linked(29, 27));
		})
	));
