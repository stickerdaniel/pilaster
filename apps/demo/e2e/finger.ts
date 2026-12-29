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
