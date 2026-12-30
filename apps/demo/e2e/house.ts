import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { deskIn, houseWith, SMALL, WHOLE, type Kept } from '../src/testing/house.ts';
import '../src/app.css';

const SERVER = 'house';
const DELAY = 'house-delay';

const pinsOf = (): Readonly<Record<string, readonly string[]>> =>
	JSON.parse(localStorage.getItem(SERVER) ?? '{}');
const kept: Kept = {
	get: (person) => pinsOf()[person] ?? null,
	set: (person, pins) =>
		localStorage.setItem(SERVER, JSON.stringify({ ...pinsOf(), [person]: pins }))
};
const late = Effect.suspend(() => Effect.sleep(Number(localStorage.getItem(DELAY) ?? 20)));

const app = mountAdmin(
	localStorage.getItem('house-size') === 'small'
		? houseWith(SMALL)
		: houseWith(WHOLE, {
				arrange: (id, changes) => Effect.andThen(late, deskIn(id, kept).arrange(id, changes)),
				pulse: (held) =>
					Effect.andThen(
						late,
						Effect.suspend(() => deskIn('1', kept).pulse(held))
					)
			}),
	{
		root: document.getElementById('app') ?? document.body,
		signIn: ChoosePerson,
		ended: SessionEnded
	}
) as Layer.Layer<never>;

Effect.runFork(Layer.launch(app));
