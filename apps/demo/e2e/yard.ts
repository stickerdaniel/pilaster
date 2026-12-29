import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import { mountAdmin } from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { openYard } from '../src/testing/yard.ts';
import '../src/app.css';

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

const handleOn = ({ client, gates }: Yard) => {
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
	return {
		stored: () => Effect.runPromise(read()),
		change: (changes: Changes) => Effect.runPromise(change(changes)),
		close: (gate: keyof typeof gates) => Effect.runPromise(Latch.close(gates[gate])),
		open: (gate: keyof typeof gates) => Effect.runPromise(Latch.open(gates[gate]))
	};
};

declare global {
	interface Window {
		yard: ReturnType<typeof handleOn>;
	}
}

const app = Layer.unwrap(
	Effect.gen(function* () {
		const yard = yield* openYard;
		const { client, views } = yard;
		for (const [id, name] of BAYS) {
			const { commits } = yield* client.CreateBay({ id, name, width: 4 });
			yield* client.BayDetails({ id }, { atLeast: commits });
		}
		const end = start + 2 * HOUR;
		const { commits } = yield* client.CreateShift({ ...SHIFT, bayId: 'a', start, end });
		yield* client.ShiftDetails({ id: 's' }, { atLeast: commits });
		window.yard = handleOn(yard);
		return mountAdmin(views, {
			root: document.getElementById('app') ?? document.body,
			signIn: ChoosePerson,
			ended: SessionEnded
		});
	})
);

Effect.runFork(Layer.launch(app));
