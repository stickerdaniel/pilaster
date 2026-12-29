import * as Effect from 'effect/Effect';

const ROUND = 25;
const ROWS = 200;

const nextTask = Effect.sleep('1 millis');

export const paced = () => {
	let from = performance.now();
	let calls = 0;
	const rest = Effect.map(nextTask, () => {
		from = performance.now();
	});
	return {
		isDue: () => {
			calls += 1;
			return calls % ROWS === 0 && performance.now() - from > ROUND;
		},
		rest
	};
};
