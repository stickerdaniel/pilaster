import type { Page } from '@playwright/test';

export const stall = (page: Page, ms: number) =>
	page.context().addInitScript((ms) => {
		const later = window.setTimeout.bind(window);
		const send = MessagePort.prototype.postMessage;
		MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
			later(() => send.call(this, message), ms);
		};
		if ('scheduler' in window) {
			const post = Scheduler.prototype.postTask;
			Scheduler.prototype.postTask = function (this: Scheduler, run: () => void, options: never) {
				return new Promise((done) => later(() => done(post.call(this, run, options)), ms));
			} as typeof post;
		}
	}, ms);
