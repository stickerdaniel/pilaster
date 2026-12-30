import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import {
	IMPORT,
	PRODUCT_NAME,
	titleOfMany,
	wordsOf,
	type AnyAction,
	type Noun,
	type RunEnd
} from '#repo/core/internal';
import { posting } from './notices-live.ts';
import { openRunRows } from './store.ts';
import { isWork } from './work.ts';

const TOLD_AFTER = 10;

interface Ended {
	readonly key: string;
	readonly person: string;
	readonly name: string;
	readonly count: number | null;
	readonly end: RunEnd;
	readonly action?: AnyAction | undefined;
	readonly noun?: Noun | undefined;
}

const number = (count: number) => count.toLocaleString('en');

const titleOf = ({ name, action, noun }: Ended, count: number) => {
	if (name === IMPORT && noun)
		return `${IMPORT} ${number(count)} ${count === 1 ? noun.one : noun.other}`;
	return action && noun ? titleOfMany(action, noun, count) : wordsOf(name);
};

const textOf = (ended: Ended, done: number, count: number) => {
	const { action, end } = ended;
	if (action && isWork(action)) {
		if (end.how === 'done') return `${action.title} is ready.`;
		return `${action.title} ${end.how === 'failed' ? 'failed' : 'stopped before its end'}.`;
	}
	const title = titleOf(ended, count);
	const leftOut = count - done;
	if (end.how === 'done')
		return `${title}: ${number(done)} done${leftOut > 0 ? `, ${number(leftOut)} left out` : ''}.`;
	if (end.how === 'failed') return `${title} failed.`;
	return `${title} stopped before its end. ${number(done)} done.`;
};

export const tellingEnds = Effect.gen(function* () {
	const rows = yield* openRunRows;
	const post = yield* posting;
	return (ended: Ended) =>
		Effect.gen(function* () {
			const { key, person, end, action } = ended;
			if (end.how === 'canceled' || end.reason?._tag === 'PersonGone') return;
			const isReady = end.how === 'done' && action !== undefined && isWork(action);
			if (!isReady && (yield* rows.age(key)) <= TOLD_AFTER) return;
			const { done, total } = yield* rows.stands(key);
			yield* post({
				id: `${PRODUCT_NAME}/run/${key}`,
				to: { person },
				text: textOf(ended, done, ended.count ?? total ?? done),
				opens: { run: key }
			});
		}).pipe(
			Effect.sandbox,
			Effect.retry(Schedule.exponential('100 millis').pipe(Schedule.upTo({ times: 5 }))),
			Effect.timeout('30 seconds'),
			Effect.catchCause((cause) =>
				Effect.logError(`Nobody tells that the run ${ended.key} has ended`, cause)
			)
		);
});
