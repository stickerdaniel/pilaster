import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';

const BETWEEN_TRIES = 25;

export const quickTries = () => {
	const clock = Clock.Clock.defaultValue();
	const sleep: Clock.Clock['sleep'] = (duration) =>
		clock.sleep(Duration.toMillis(duration) === BETWEEN_TRIES ? Duration.millis(1) : duration);
	const quick: Clock.Clock = Object.create(clock, { sleep: { value: sleep } });
	Object.assign(Clock.Clock, { defaultValue: () => quick });
};
