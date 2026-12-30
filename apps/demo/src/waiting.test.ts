import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import type { OwnRun, PanelSources, Waiting } from '#repo/core/internal';
import { button, visit } from './testing/app.ts';
import { deskIn, houseWith, SMALL, WHOLE, type Kept } from './testing/house.ts';
import { STATES } from './testing/run-states.ts';

const OFFICE = '1';
const RECEPTION = '10';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const pinsWith = (pins: readonly string[] | null = null): Kept => ({
	get: () => pins,
	set: () => undefined,
	inputOf: () => undefined,
	take: () => undefined
});

const opens = Effect.fn(function* (
	numbers: readonly Waiting[],
	{
		person = OFFICE,
		url = '/rooms',
		groups = WHOLE,
		pins = null,
		house = {},
		counted = ['Bookings'],
		bell = false,
		runs
	}: {
		readonly person?: string;
		readonly url?: string;
		readonly groups?: Parameters<typeof houseWith>[0];
		readonly pins?: readonly string[] | null;
		readonly house?: Parameters<typeof houseWith>[2];
		readonly counted?: readonly string[];
		readonly bell?: boolean;
		readonly runs?: readonly OwnRun[];
	} = {}
) {
	const asked: Array<Parameters<NonNullable<PanelSources['pulse']>>[0]> = [];
	const server = { numbers, runs: runs ?? [] };
	const { arrange, pulse } = deskIn(person, pinsWith(pins));
	const session = yield* visit('', {
		person,
		url,
		measured: bell,
		views: houseWith(
			groups,
			{
				arrange,
				counted,
				...(bell && { mark: () => Effect.void }),
				...(runs && { runs: {} as NonNullable<PanelSources['runs']> }),
				pulse: (held) => {
					asked.push(held);
					return Effect.map(pulse(held), (answer) => ({
						...answer,
						runs: server.runs,
						...(bell && { notices: { unread: 0, ...(held.notices && { list: [] }) } }),
						...(held.waiting && { waiting: server.numbers })
					}));
				}
			},
			{ waits: ['Bookings'], ...house }
		) as never
	});
	yield* session.answered;
	return { session, asked, server };
});
type Session = Effect.Success<ReturnType<typeof opens>>['session'];

const MENU = HtmlLocator.role('navigation', { name: 'Menu' });
const textsIn = (session: Session, where: Locator.Locator) =>
	session.root.all(where).map((node) => Locator.textOf(node).replace(/\s+/g, ' ').trim());
const linksIn = (session: Session, name: string) =>
	textsIn(
		session,
		Locator.inside(
			MENU,
			Locator.inside(HtmlLocator.role('list', { name }), HtmlLocator.role('link'))
		)
	);
const press = Effect.fn(function* (session: Session, name: string) {
	yield* session.click(button(name));
	yield* session.answered;
});

const seven = [{ resource: 'Bookings', count: 7 }];

test('the menu says how many records wait at an entry, and says nothing at the others', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens([...seven, { resource: 'Rooms', count: 0 }]);
			expect(linksIn(session, 'Pinned')).toEqual([
				'Rooms',
				'Bookings 7 waiting',
				'Repairs',
				'People',
				'Parcels'
			]);
			yield* press(session, 'Toggle sidebar');
			expect(linksIn(session, 'Pinned')).toContain('Bookings 7 waiting');
		})
	));

test('a closed entry carries the sum of its lenses, an open one leaves each number at its lens', () =>
	run(
		Effect.gen(function* () {
			const house = { waits: ['Offers', 'Bookings'], totals: { Offers: () => 4 } };
			const none = [{ resource: 'Repairs', count: 0 }];
			const { session } = yield* opens(none, { house });
			expect(linksIn(session, 'Pinned')).toContain('Repairs 4 waiting');
			yield* session.follow('/repairs');
			yield* session.answered;
			expect(linksIn(session, 'Pinned')).toContain('Repairs');
			expect(linksIn(session, 'Lenses of Repairs')).toEqual([
				'Due this week',
				'Waiting for an offer 4 waiting'
			]);
		})
	));

test('a pinned lens has its own number', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens([], {
				pins: ['Repairs/list/WaitingForAnOffer', 'Rooms'],
				house: { waits: ['Offers', 'Bookings'], totals: { Offers: () => 4 } }
			});
			expect(linksIn(session, 'Pinned')[0]).toBe('Waiting for an offer 4 waiting');
		})
	));

test('a folded group says how many records wait in it', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(seven, {
				groups: { ...SMALL, Desk: ['Bookings', 'Parcels'] },
				house: { waits: ['Bookings'] }
			});
			const heading = (name: string | RegExp) =>
				Locator.inside(MENU, HtmlLocator.role('button', { name }));
			expect(linksIn(session, 'Desk')).toEqual(['Bookings 7 waiting', 'Parcels']);
			yield* session.click(heading('Desk'));
			yield* session.answered;
			expect(textsIn(session, heading(/^Desk/))).toEqual(['Desk 7 waiting']);
			expect(textsIn(session, heading(/^Access/))).toEqual(['Access']);
		})
	));

test('the panel of all resources has the numbers, and a hit of its search has none', () =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens(seven);
			yield* press(session, 'All resources');
			const inPanel = () =>
				textsIn(
					session,
					Locator.inside(
						HtmlLocator.role('dialog', { name: /^All resources/ }),
						HtmlLocator.role('link')
					)
				).filter((text) => text.startsWith('Bookings'));
			expect(inPanel()).toEqual(['Bookings 7 waiting']);
			yield* session.type(HtmlLocator.label('Find a resource'), 'bookings');
			yield* session.answered;
			expect(inPanel().join()).not.toContain('waiting');
		})
	));

test.each([
	[999, '999'],
	[1000, '999+'],
	[1204, '999+']
])('%i waiting records read %s', (count, text) =>
	run(
		Effect.gen(function* () {
			const { session } = yield* opens([{ resource: 'Bookings', count }]);
			expect(linksIn(session, 'Pinned')).toContain(`Bookings ${text} waiting`);
		})
	)
);

test('a list outside the menu says at its lenses how many records wait', () =>
	run(
		Effect.gen(function* () {
			const open = (waiting: number) =>
				opens([], {
					url: '/repairs',
					house: {
						outOfMenu: ['Repairs'],
						waits: ['Offers', 'Bookings'],
						totals: { Offers: () => waiting }
					}
				});
			const { session } = yield* open(3);
			yield* press(session, 'Lenses, 3 waiting');
			expect(textsIn(session, HtmlLocator.role('menuitem'))).toEqual([
				'Due this week',
				'Waiting for an offer 3'
			]);
			const { session: idle } = yield* open(0);
			yield* idle.expect(button('Lenses')).toExist();
		})
	));

test('a round of the page is one request, and a number falls within 30 seconds without a click', () =>
	run(
		Effect.gen(function* () {
			const { session, asked, server } = yield* opens(seven);
			asked.splice(0);
			server.numbers = [{ resource: 'Bookings', count: 6 }];
			yield* session.wait('30 seconds');
			yield* session.answered;
			expect(asked).toHaveLength(1);
			expect(linksIn(session, 'Pinned')).toContain('Bookings 6 waiting');
			server.numbers = [];
			yield* session.wait('30 seconds');
			yield* session.answered;
			expect(linksIn(session, 'Pinned')).toContain('Bookings');
		})
	));

test.each([
	['ends between two rounds', 'opens'],
	['goes on', 'works']
])('a run that asks every 2 seconds and %s counts once in 30 seconds', (_, then) =>
	run(
		Effect.gen(function* () {
			const works = STATES.filter(({ id }) => id === 'works');
			const { session, asked, server } = yield* opens(seven, { runs: works });
			asked.splice(0);
			server.numbers = [{ resource: 'Bookings', count: 6 }];
			yield* session.wait('20 seconds');
			yield* session.answered;
			expect(asked.length).toBeGreaterThan(8);
			expect(asked.filter(({ waiting }) => waiting)).toEqual([]);
			server.runs = STATES.filter(({ id }) => id === then);
			yield* session.wait('10 seconds');
			yield* session.answered;
			expect(asked.filter(({ waiting }) => waiting)).toHaveLength(1);
			expect(linksIn(session, 'Pinned')).toContain('Bookings 6 waiting');
		})
	)
);

test('the list of the bell opens without a count, and the numbers stay', () =>
	run(
		Effect.gen(function* () {
			const { session, asked } = yield* opens(seven, { bell: true });
			asked.splice(0);
			yield* press(session, button('Notices'));
			expect(asked.filter(({ notices }) => notices)).toHaveLength(1);
			expect(asked.filter(({ waiting }) => waiting)).toEqual([]);
			expect(linksIn(session, 'Pinned')).toContain('Bookings 7 waiting');
		})
	));

test('a hidden tab asks for no number, and asks once when it comes back', () =>
	run(
		Effect.gen(function* () {
			let totals = 0;
			const { session, asked } = yield* opens(seven, {
				house: {
					waits: ['Offers', 'Bookings'],
					totals: { Offers: () => (totals += 1) }
				}
			});
			yield* session.setVisible(false);
			yield* session.answered;
			asked.splice(0);
			totals = 0;
			for (let half = 0; half < 6; half += 1) yield* session.wait('30 seconds');
			expect([asked.length, totals]).toEqual([0, 0]);
			yield* session.setVisible(true);
			yield* session.answered;
			expect([asked.length, totals]).toEqual([1, 1]);
		})
	));

test('a resource with queries of its own is asked by its filter, and by nobody without the right', () =>
	run(
		Effect.gen(function* () {
			const asked: unknown[] = [];
			const open = (person: string) =>
				opens([], {
					person,
					house: {
						waits: ['Bookings', 'People'],
						totals: {
							People: ({ filters }) => {
								asked.push(filters);
								return 5;
							}
						}
					}
				});
			const { session } = yield* open(OFFICE);
			expect(linksIn(session, 'Pinned')).toContain('People 5 waiting');
			expect(asked).toEqual([{ state: ['open'] }]);
			asked.splice(0);
			const { session: reception } = yield* open(RECEPTION);
			expect(asked).toEqual([]);
			expect(linksIn(reception, 'Pinned').join()).not.toContain('waiting');
		})
	));
