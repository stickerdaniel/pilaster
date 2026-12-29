import type { Page } from '@playwright/test';

export const giveEachTaskItsFrames = async (page: Page) => {
	await page.addInitScript(() => {
		let isSlow = false;
		let last = Promise.resolve();
		const inTurn = (run: () => void) => {
			if (!isSlow) return run();
			const drawn = () =>
				new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			last = last.then(drawn).then(run);
		};
		const send = MessagePort.prototype.postMessage;
		MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
			inTurn(() => send.call(this, message));
		};
		if ('scheduler' in window) {
			const post = Scheduler.prototype.postTask;
			Scheduler.prototype.postTask = function (this: Scheduler, run: () => void, options: never) {
				return new Promise((done) => inTurn(() => done(post.call(this, run, options))));
			} as typeof post;
		}
		addEventListener('slow', () => (isSlow = true));
	});
	return () => page.evaluate(() => void dispatchEvent(new Event('slow')));
};
