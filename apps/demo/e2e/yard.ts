import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { openYard } from '../src/testing/yard.ts';
import { launch, type Late } from './launch.ts';

const BAYS = [
	['a', 'North'],
	['b', 'South'],
	['c', 'East']
] as const;
const HOUR = 3_600_000;
const start = Date.UTC(2026, 11, 28, 11);
const SHIFT = { id: 's', task: 'Paint', clientIds: [], state: 'agreed', cover: 'found' } as const;

type Yard = Effect.Success<typeof openYard>;
type Changes = Parameters<Yard['client']['UpdateShift']>[0]['changes'];

const handleOn = ({ client, gates, line, keeps }: Yard) => {
	const doors = { ...gates, line };
	const read = (commits?: Parameters<typeof client.ShiftDetails>[1]) =>
		Effect.map(client.ShiftDetails({ id: 's' }, commits), (found) => {
			if (!found) throw new Error('no shift');
			return found.record;
		});
	const change = Effect.fn(function* (changes: Changes) {
		const { revision = 0 } = yield* read();
		const { commits } = yield* client.UpdateShift({ id: 's', revision, changes });
		yield* read({ atLeast: commits });
	});
	const removeForGood = Effect.gen(function* () {
		keeps.removed = false;
		const archived = yield* client.ArchiveShift({ id: 's' });
		yield* read({ atLeast: archived.commits });
		const { commits } = yield* client.DeleteShift({ id: 's' });
		yield* client.ShiftDetails({ id: 's' }, { atLeast: commits });
	});
	return {
		stored: () => Effect.runPromise(read()),
		change: (changes: Changes) => Effect.runPromise(change(changes)),
		removeForGood: () => Effect.runPromise(removeForGood),
		close: (door: keyof typeof doors) => Effect.runPromise(Latch.close(doors[door])),
		open: (door: keyof typeof doors) => Effect.runPromise(Latch.open(doors[door]))
	};
};

declare global {
	interface Window {
		yard: Late<ReturnType<typeof handleOn>>;
	}
}

const filled = Effect.tap(
	openYard,
	Effect.fnUntraced(function* ({ client }) {
		for (const [id, name] of BAYS) {
			const { commits } = yield* client.CreateBay({ id, name, width: 4 });
			yield* client.BayDetails({ id }, { atLeast: commits });
		}
		const end = start + 2 * HOUR;
		const { commits } = yield* client.CreateShift({ ...SHIFT, bayId: 'a', start, end });
		yield* client.ShiftDetails({ id: 's' }, { atLeast: commits });
	})
);

window.yard = launch(filled, handleOn);
