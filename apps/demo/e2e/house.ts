import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { PanelSources } from '#repo/core/internal';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { noticesIn } from '../src/testing/notices.ts';
import { deskIn, houseWith, SMALL, WHOLE, type Kept } from '../src/testing/house.ts';
import '../src/app.css';

const SERVER = 'house';
const DELAY = 'house-delay';

const TAKEN = 'house-taken';

const takenIds = (): Readonly<Record<string, string>> =>
	JSON.parse(localStorage.getItem(TAKEN) ?? '{}');
const pinsOf = (): Readonly<Record<string, readonly string[]>> =>
	JSON.parse(localStorage.getItem(SERVER) ?? '{}');
const kept: Kept = {
	get: (person) => pinsOf()[person] ?? null,
	set: (person, pins) =>
		localStorage.setItem(SERVER, JSON.stringify({ ...pinsOf(), [person]: pins })),
	inputOf: (commandId) => takenIds()[commandId],
	take: (commandId, input) =>
		localStorage.setItem(TAKEN, JSON.stringify({ ...takenIds(), [commandId]: input }))
};
const late = Effect.suspend(() => Effect.sleep(Number(localStorage.getItem(DELAY) ?? 20)));
const freed = (what: 'steps' | 'receipts' | 'answers') =>
	Effect.repeat(Effect.sleep('20 millis'), {
		until: () => sessionStorage.getItem('house-holds') !== what
	});
const personNow = (): string =>
	JSON.parse(localStorage.getItem('admin/session') ?? '{}').person?.id ?? '1';
let questions = 0;
Object.assign(window, { questions: () => questions });

const list = localStorage.getItem('house-notices');
const told = list === null ? undefined : noticesIn(JSON.parse(list));
Object.assign(window, { notices: told?.server });
const sourceFor = (person: string): Required<Pick<PanelSources, 'arrange' | 'pulse'>> =>
	told?.sourceFor(person, kept) ?? deskIn(person, kept);

const outside = localStorage.getItem('house-outside');

const app = mountAdmin(
	localStorage.getItem('house-size') === 'small'
		? houseWith(SMALL)
		: houseWith(
				WHOLE,
				{
					arrange: (id, changes, commandId) =>
						Effect.andThen(late, freed('steps')).pipe(
							Effect.andThen(deskIn(id, kept).arrange(id, changes, commandId)),
							Effect.tap(freed('receipts'))
						),
					...(told && {
						mark: (id, as, keys, commandId) =>
							Effect.andThen(late, told.sourceFor(id, kept).mark(id, as, keys, commandId)).pipe(
								Effect.tap(freed('receipts'))
							)
					}),
					pulse: (held) =>
						Effect.suspend(() => {
							questions += 1;
							return Effect.andThen(late, sourceFor(personNow()).pulse(held));
						}).pipe(Effect.tap(freed('answers')))
				},
				{
					twins: localStorage.getItem('house-twins') !== null,
					...(outside !== null && {
						outOfMenu: [outside],
						waits: ['Offers', 'Bookings'],
						totals: { Offers: () => 3 }
					})
				}
			),
	{
		root: document.getElementById('app') ?? document.body,
		signIn: ChoosePerson,
		ended: SessionEnded
	}
) as Layer.Layer<never>;

Effect.runFork(Layer.launch(app));
