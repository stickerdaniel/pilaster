import type { Page } from '@playwright/test';

export const fingerOn = async (page: Page, browserName: string, x: number, y: number) => {
	if (browserName === 'chromium') {
		const finger = await page.context().newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number, left = x) =>
			finger.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: type === 'touchEnd' ? [] : [{ x: left, y }]
			});
		await touch('touchStart', y);
		return {
			move: (y: number, left = x) => touch('touchMove', y, left),
			end: () => touch('touchEnd', y)
		};
	}
	const target = await page.evaluateHandle(
		([x, y]) => document.elementFromPoint(x, y) ?? document.body,
		[x, y] as const
	);
	let at = { x, y };
	const point = (type: string) =>
		target.evaluate(
			(target, { type, x, y }) => {
				target.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						cancelable: true,
						pointerId: 7,
						pointerType: 'touch',
						isPrimary: true,
						buttons: type === 'pointerup' ? 0 : 1,
						clientX: x,
						clientY: y
					})
				);
			},
			{ type, ...at }
		);
	await point('pointerdown');
	return {
		move: (y: number, left = x) => {
			at = { x: left, y };
			return point('pointermove');
		},
		end: () => point('pointerup')
	};
};

export const swipe = async (
	page: Page,
	browserName: string,
	{ x, y }: { readonly x: number; readonly y: number },
	across: number
) => {
	const steps = [1 / 3, 2 / 3, 1].map((part) => x + across * part);
	if (browserName !== 'chromium') {
		const finger = await fingerOn(page, browserName, x, y);
		await Promise.all(steps.map((left) => finger.move(y, left)));
		return finger.end();
	}
	const finger = await page.context().newCDPSession(page);
	const now = Date.now() / 1000;
	const touch = (type: 'touchStart' | 'touchMove', left: number, at: number) =>
		finger.send('Input.dispatchTouchEvent', {
			type,
			touchPoints: [{ x: left, y }],
			timestamp: now + at / 100
		});
	await Promise.all([
		touch('touchStart', x, 0),
		...steps.map((left, at) => touch('touchMove', left, at + 1)),
		finger.send('Input.dispatchTouchEvent', {
			type: 'touchEnd',
			touchPoints: [],
			timestamp: now + 0.031
		})
	]);
};
