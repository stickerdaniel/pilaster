import { join } from 'node:path';
import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';

const ORIGIN = 'http://localhost';
const HARBOUR = 'Harbour at night';
const FLOOR = 'Floor plan';
const RULES = 'House rules';
const KEYS = 'Keys and alarm';
const WORKSHOP = 'Workshop';
const FIVE = [HARBOUR, FLOOR, RULES, KEYS, WORKSHOP];

const SLOW = 0.2;

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

interface Place {
	readonly name: string;
	readonly top: number;
	readonly bottom: number;
}

const openList = async (page: Page, rows = 5) => {
	await page.route(`${ORIGIN}/**`, (route) =>
		route.fulfill({ path: join(DIST, new URL(route.request().url()).pathname) })
	);
	await page.goto(`${ORIGIN}/e2e/sorted.html?rows=${rows}`);
	await expect(page.getByRole('listitem')).toHaveCount(rows);
};

const handle = (page: Page, name: string) =>
	page.getByRole('button', { name: `Move ${name}`, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, name: string) =>
	page.getByRole('listitem').filter({ has: handle(page, name) });

const places = (page: Page) =>
	page.getByRole('listitem').evaluateAll((rows) =>
		rows.map((row): Place => {
			const { top, bottom } = row.getBoundingClientRect();
			const name = row.querySelector('[aria-label^="Move "]')?.getAttribute('aria-label') ?? '';
			return { name: name.replace('Move ', ''), top, bottom };
		})
	);
const names = async (page: Page) => (await places(page)).map(({ name }) => name);

const placeOf = async (page: Page, name: string) => {
	const place = (await places(page)).find((place) => place.name === name);
	if (!place) throw new Error(`${name} is not in the list`);
	return place;
};

const middleOf = async (page: Page, name: string) => {
	const box = await handle(page, name).boundingBox();
	if (!box) throw new Error(`${name} has no handle`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const stands = async (page: Page) => {
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					document
						.getAnimations()
						.filter(
							({ effect, playState }) =>
								playState === 'running' &&
								effect instanceof KeyframeEffect &&
								effect.target?.matches('li')
						).length
			)
		)
		.toBe(0);
	await page.evaluate(() => new Promise(requestAnimationFrame));
};

const film = async (page: Page) => {
	await page.evaluate((speed) => {
		const { animate } = Element.prototype;
		Element.prototype.animate = function (...options) {
			const animation = animate.apply(this, options);
			animation.playbackRate = speed;
			return animation;
		};
		const frames: Array<readonly Place[]> = [];
		const next = () => {
			frames.push(
				[...document.querySelectorAll('li')].map((row) => {
					const { top, bottom } = row.getBoundingClientRect();
					const name = row.querySelector('[aria-label^="Move "]')?.getAttribute('aria-label') ?? '';
					return { name: name.replace('Move ', ''), top, bottom };
				})
			);
			requestAnimationFrame(next);
		};
		next();
		Object.assign(window, { filmed: frames });
	}, SLOW);
	return {
		length: () => page.evaluate((): number => Reflect.get(window, 'filmed').length),
		since: (first: number) =>
			page.evaluate((first) => (Reflect.get(window, 'filmed') as Place[][]).slice(first), first)
	};
};

const wayOf = (frames: ReadonlyArray<readonly Place[]>, name: string) =>
	frames.flatMap((places) => places.filter((place) => place.name === name).map(({ top }) => top));

const expectGlide = (tops: readonly number[], way: string) => {
	const [first = 0, last = 0] = [tops[0], tops.at(-1)];
	const [low, high] = [Math.min(first, last), Math.max(first, last)];
	expect(high - low, `${way}: has a way to go`).toBeGreaterThan(4);
	expect(Math.min(...tops), `${way}: stays on its way`).toBeGreaterThanOrEqual(low - 1);
	expect(Math.max(...tops), `${way}: stays on its way`).toBeLessThanOrEqual(high + 1);
	const between = tops.filter((top) => top > low + 1 && top < high - 1);
	expect(between.length, `${way}: is seen between both ends`).toBeGreaterThan(0);
};

const lift = async (page: Page, name: string) => {
	const at = await middleOf(page, name);
	await page.mouse.move(at.x, at.y);
	await page.mouse.down();
	return async (down: number, steps = 6, right = 0) => {
		await page.mouse.move(at.x + right, at.y + down, { steps });
		return at.y + down;
	};
};

const besideTheGap = async (page: Page, lifted: string, away: number) => {
	const all = await places(page);
	const others = all.filter(({ name }) => name !== lifted);
	const after = others.findIndex(
		({ top }, at) => at > 0 && top - (others[at - 1]?.bottom ?? top) > 1
	);
	const above = others.at(after - (after < 0 ? 0 : 1));
	const at = all.find(({ name }) => name === lifted);
	if (!above || !at) throw new Error(`${lifted} has no gap`);
	return above.bottom + away - at.top;
};

const gapOf = async (page: Page, lifted: string) => {
	const others = (await places(page)).filter(({ name }) => name !== lifted);
	const spaces = others.map(({ top }, index) => ({
		before: others[index]?.name,
		size: Math.round(top - (others[index - 1]?.bottom ?? top))
	}));
	return spaces.filter(({ size }) => Math.abs(size) > 1);
};

const rests = async (page: Page, lifted: string, pointer: number) => {
	await expect
		.poll(async () => Math.abs((await middleOf(page, lifted)).y - pointer))
		.toBeLessThanOrEqual(1);
	await stands(page);
};

for (const width of [1440, 390])
	test.describe(`at ${width} px`, () => {
		test.use({ viewport: { width, height: 900 } });

		test('the lifted row stays under the pointer, above the others and shaded', async ({
			page
		}) => {
			await openList(page);
			const start = await placeOf(page, FLOOR);
			const move = await lift(page, FLOOR);
			for (const down of [10, 57, 130, 210, -40, 24]) {
				await move(down, 2);
				await expect
					.poll(async () => (await placeOf(page, FLOOR)).top - start.top)
					.toBeCloseTo(down, 0);
			}
			const { x } = await middleOf(page, FLOOR);
			const { top, bottom } = await placeOf(page, FLOOR);
			const seen = () =>
				page.evaluate(
					([x, ...heights]) =>
						heights.map((y) =>
							document.elementFromPoint(x, y)?.closest('li')?.textContent.includes('Floor plan')
						),
					[x, top + 4, bottom - 4] as const
				);
			await expect.poll(seen).toEqual([true, true]);
			const shade = () =>
				row(page, FLOOR).evaluate((row) => {
					const { opacity, boxShadow } = getComputedStyle(row, '::before');
					return boxShadow === 'none' ? 0 : Number(opacity);
				});
			await expect.poll(shade).toBe(1);
			await page.mouse.up();
			await expect.poll(shade).toBe(0);
			const corners = () => row(page, FLOOR).evaluate((row) => getComputedStyle(row).borderRadius);
			await expect.poll(corners).toBe('0px');
		});

		test('the gap is where the row lands, and rows of different heights keep their distances', async ({
			page
		}) => {
			await openList(page);
			const start = await places(page);
			const { top, bottom } = await placeOf(page, FLOOR);
			const size = Math.round(bottom - top);
			const middles = Object.fromEntries(
				start.map(({ name, top, bottom }) => [name, (top + bottom) / 2])
			);
			const from = await middleOf(page, FLOOR);
			const move = await lift(page, FLOOR);
			const to = (name: string, beyond: number) => move((middles[name] ?? 0) - from.y + beyond);

			await to(RULES, 3);
			await expect.poll(() => gapOf(page, FLOOR)).toEqual([{ before: KEYS, size }]);
			await to(KEYS, 3);
			await expect.poll(() => gapOf(page, FLOOR)).toEqual([{ before: WORKSHOP, size }]);
			await to(HARBOUR, -3);
			await expect.poll(() => gapOf(page, FLOOR)).toEqual([]);
			await to(KEYS, 3);
			await expect.poll(() => gapOf(page, FLOOR)).toEqual([{ before: WORKSHOP, size }]);
			await stands(page);
			const open = await places(page);
			await page.mouse.up();
			await expect.poll(() => names(page)).toEqual([HARBOUR, RULES, KEYS, FLOOR, WORKSHOP]);
			await stands(page);
			const landed = await places(page);
			for (const { name, top } of landed.filter(({ name }) => name !== FLOOR)) {
				const before = open.find((place) => place.name === name);
				expect(Math.abs(top - (before?.top ?? 0)), name).toBeLessThanOrEqual(1);
			}
			expect(await gapOf(page, '')).toEqual([]);
		});

		test('no two rows overlap during a drag, and after the release each one glides', async ({
			page
		}) => {
			await openList(page, 12);
			const before = await names(page);
			const { since, length } = await film(page);
			const move = await lift(page, FLOOR);
			await move(300, 30);
			await move(80, 20);
			await move(-70, 10);
			await rests(page, FLOOR, await move(260, 25));
			await rests(page, FLOOR, await move(260 + (await besideTheGap(page, FLOOR, 20))));
			const released = await length();
			await page.mouse.up();
			await expect.poll(() => names(page)).not.toEqual(before);
			await stands(page);
			const frames = await since(0);
			for (const frame of frames) {
				const others = frame.filter(({ name }) => name !== FLOOR);
				for (const [index, { name, bottom }] of others.entries()) {
					const next = others[index + 1];
					if (next) expect(bottom - next.top, `${name} on ${next.name}`).toBeLessThanOrEqual(1);
				}
			}
			const after = frames.slice(released - 1);
			expectGlide(wayOf(after, FLOOR), FLOOR);
			for (const name of new Set(after.flatMap((places) => places.map(({ name }) => name)))) {
				const tops = wayOf(after, name);
				if (name !== FLOOR) expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
			}
		});
	});

test('a drag near the edge scrolls the page, and nothing jumps at the release', async ({
	page
}) => {
	await openList(page, 30);
	const { since, length } = await film(page);
	const move = await lift(page, FLOOR);
	const { y } = await middleOf(page, FLOOR);
	await move(870 - y);
	await page.waitForFunction(() => scrollY > 500);
	await rests(page, FLOOR, await move(600 - y));
	await rests(page, FLOOR, await move(600 - y + (await besideTheGap(page, FLOOR, 20))));
	const released = await length();
	const scrolled = await page.evaluate(() => scrollY);
	await page.mouse.up();
	await expect.poll(async () => (await names(page)).indexOf(FLOOR)).toBeGreaterThan(8);
	await stands(page);
	expect(await page.evaluate(() => scrollY)).toBe(scrolled);
	const after = await since(released - 1);
	expectGlide(wayOf(after, FLOOR), FLOOR);
	for (const name of (await names(page)).filter((name) => name !== FLOOR)) {
		const tops = wayOf(after, name);
		expect(Math.max(...tops) - Math.min(...tops), name).toBeLessThanOrEqual(1);
	}
});

test('the page stays when a button moves its row out of sight', async ({ page }) => {
	await openList(page, 30);
	const first = button(page, 'Make Workshop 3 the first');
	await first.focus();
	await page.waitForFunction(() => scrollY > 500);
	const scrolled = await page.evaluate(() => scrollY);
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await names(page))[0]).toBe('Workshop 3');
	await stands(page);
	expect(await page.evaluate(() => scrollY)).toBe(scrolled);
	await expect(first).toBeFocused();
});

for (const [way, end] of [
	['Escape', (page: Page) => page.keyboard.press('Escape')],
	['a release outside', (page: Page) => page.mouse.up()]
] as const)
	test(`after ${way} the row glides back, and the order stays`, async ({ page }) => {
		await openList(page);
		const start = await placeOf(page, FLOOR);
		const { since, length } = await film(page);
		const move = await lift(page, FLOOR);
		await rests(page, FLOOR, await (way === 'Escape' ? move(150) : move(-60, 6, 700)));
		const released = await length();
		await end(page);
		await expect
			.poll(async () => Math.abs((await placeOf(page, FLOOR)).top - start.top))
			.toBeLessThanOrEqual(1);
		await stands(page);
		expectGlide(wayOf(await since(released - 1), FLOOR), FLOOR);
		expect(await names(page)).toEqual(FIVE);
		await page.mouse.up();
		expect(await names(page)).toEqual(FIVE);
	});

test('the keyboard lifts, moves, places and puts back a row, and each step slides', async ({
	page
}) => {
	await openList(page);
	const status = page.getByRole('status');
	const { since, length } = await film(page);
	const slides = async (name: string, act: () => Promise<unknown>) => {
		await stands(page);
		const first = await length();
		const { top } = await placeOf(page, name);
		await act();
		await expect
			.poll(async () => Math.abs((await placeOf(page, name)).top - top))
			.toBeGreaterThan(4);
		await stands(page);
		expectGlide(wayOf(await since(first - 1), name), name);
	};
	await handle(page, FLOOR).focus();
	await page.keyboard.press('Enter');
	await expect(status).toContainText('Floor plan lifted');
	await slides(FLOOR, () => page.keyboard.press('ArrowDown'));
	await expect(status).toHaveText('Floor plan moved. Place 3 of 5');
	await slides(KEYS, () => page.keyboard.press('ArrowDown'));
	await slides(FLOOR, () => page.keyboard.press('Home'));
	await expect(status).toHaveText('Floor plan moved. Place 1 of 5');
	await slides(WORKSHOP, () => page.keyboard.press('End'));
	await slides(FLOOR, () => page.keyboard.press('ArrowUp'));
	const { top } = await placeOf(page, FLOOR);
	const { bottom: above } = await placeOf(page, KEYS);
	expect(Math.abs(top - above)).toBeLessThanOrEqual(1);
	await page.keyboard.press('Enter');
	await expect(status).toHaveText('Floor plan placed. Place 4 of 5');
	await expect.poll(() => names(page)).toEqual([HARBOUR, RULES, KEYS, FLOOR, WORKSHOP]);
	await expect(handle(page, FLOOR)).toBeFocused();

	await page.keyboard.press('Space');
	await expect(status).toContainText('Floor plan lifted');
	await page.keyboard.press('Home');
	await expect(status).toHaveText('Floor plan moved. Place 1 of 5');
	await slides(FLOOR, () => page.keyboard.press('Escape'));
	await expect(status).toHaveText('Floor plan put back. Place 4 of 5');
	expect(await names(page)).toEqual([HARBOUR, RULES, KEYS, FLOOR, WORKSHOP]);
	await expect(handle(page, FLOOR)).toBeFocused();
});

for (const { who, act, order, moved } of [
	{
		who: 'a button outside the handle',
		act: (page: Page) => button(page, `Make ${KEYS} the first`).click(),
		order: [KEYS, HARBOUR, FLOOR, RULES, WORKSHOP],
		moved: [KEYS, HARBOUR, FLOOR, RULES]
	},
	{
		who: 'another person',
		act: (page: Page) => button(page, 'Reverse').click(),
		order: FIVE.toReversed(),
		moved: [HARBOUR, FLOOR, KEYS, WORKSHOP]
	},
	{
		who: 'two clicks on two handles',
		act: async (page: Page) => {
			await handle(page, HARBOUR).click();
			await handle(page, KEYS).click();
		},
		order: [FLOOR, RULES, KEYS, HARBOUR, WORKSHOP],
		moved: [HARBOUR, KEYS]
	}
])
	test(`rows slide to the order that ${who} makes`, async ({ page }) => {
		await openList(page);
		const { since, length } = await film(page);
		const first = await length();
		await act(page);
		await expect.poll(() => names(page)).toEqual(order);
		await stands(page);
		const frames = await since(first - 1);
		for (const name of moved) {
			const tops = wayOf(frames, name);
			const [low, high] = [Math.min(...tops), Math.max(...tops)];
			expect(high - low, name).toBeGreaterThan(4);
			expect(
				tops.filter((top) => top > low + 1 && top < high - 1).length,
				`${name} is seen between both ends`
			).toBeGreaterThan(0);
		}
		expect(await gapOf(page, '')).toEqual([]);
	});

test.describe('with less motion', () => {
	test.use({ contextOptions: { reducedMotion: 'reduce' } });

	test('a person sees each change at once', async ({ page }) => {
		await openList(page);
		const { since } = await film(page);
		const start = await places(page);
		const move = await lift(page, FLOOR);
		await move(150);
		await expect.poll(() => gapOf(page, FLOOR)).not.toEqual([]);
		await page.mouse.up();
		await expect.poll(() => names(page)).toEqual([HARBOUR, RULES, KEYS, FLOOR, WORKSHOP]);
		await button(page, `Make ${WORKSHOP} the first`).click();
		await expect.poll(() => names(page)).toEqual([WORKSHOP, HARBOUR, RULES, KEYS, FLOOR]);
		await stands(page);
		const end = await places(page);
		const seen = new Set(wayOf(await since(0), WORKSHOP).map(Math.round));
		const ends = [start, end].map((places) =>
			Math.round(places.find(({ name }) => name === WORKSHOP)?.top ?? 0)
		);
		expect([...seen]).toEqual(ends);
	});
});

test('a row keeps its input with text, focus and caret when it moves', async ({ page }) => {
	await openList(page);
	const input = page.getByRole('textbox', { name: `Description of ${RULES}` });
	await input.fill('the kitchen');
	await input.evaluate((input: HTMLInputElement) => input.setSelectionRange(4, 4));
	await page.evaluate(() =>
		[...document.querySelectorAll('button')]
			.find(({ textContent }) => textContent === 'Add')
			?.click()
	);
	await expect(page.getByRole('listitem')).toHaveCount(6);
	await button(page, `Make ${RULES} the first`).evaluate((button: HTMLElement) => button.click());
	await expect.poll(async () => (await names(page))[0]).toBe(RULES);
	await expect(input).toBeFocused();
	await page.keyboard.type('old ');
	await expect(input).toHaveValue('the old kitchen');
	await stands(page);
	const move = await lift(page, RULES);
	await move(150);
	await page.mouse.up();
	await expect.poll(async () => (await names(page))[0]).not.toBe(RULES);
	await expect(input).toHaveValue('the old kitchen');
});

for (const { change, order } of [
	{ change: 'Add', order: ['New picture', HARBOUR, RULES, KEYS, FLOOR, WORKSHOP] },
	{ change: 'Remove', order: [RULES, KEYS, FLOOR, WORKSHOP] }
])
	test(`a drag ends in a true order after another person uses ${change}`, async ({ page }) => {
		await openList(page);
		const errors: Error[] = [];
		page.on('pageerror', (error) => errors.push(error));
		const move = await lift(page, FLOOR);
		await rests(page, FLOOR, await move(150));
		const { top } = await placeOf(page, FLOOR);
		await button(page, change).evaluate((button: HTMLElement) => button.click());
		await expect.poll(async () => (await names(page)).length).toBe(order.length);
		expect(Math.abs((await placeOf(page, FLOOR)).top - top)).toBeLessThanOrEqual(1);
		await stands(page);
		const { top: under, bottom } = await placeOf(page, KEYS);
		const { y } = await middleOf(page, FLOOR);
		await move(150 + (under + bottom) / 2 - y + 5);
		await page.mouse.up();
		await expect.poll(() => names(page)).toEqual(order);
		await stands(page);
		expect(await gapOf(page, '')).toEqual([]);
		expect(errors).toEqual([]);
	});

for (const [what, change, lifted] of [
	['turns the list around', 'Reverse', FLOOR],
	['removes the lifted row', 'Remove', HARBOUR]
] as const)
	test(`no row is lost or doubled when another person ${what} during a drag`, async ({ page }) => {
		await openList(page);
		const errors: Error[] = [];
		page.on('pageerror', (error) => errors.push(error));
		const move = await lift(page, lifted);
		await move(150);
		await button(page, change).evaluate((button: HTMLElement) => button.click());
		const left = change === 'Remove' ? FIVE.slice(1) : FIVE;
		await expect(page.getByRole('listitem')).toHaveCount(left.length);
		await move(170);
		await page.mouse.up();
		await stands(page);
		expect((await names(page)).toSorted()).toEqual(left.toSorted());
		expect(await gapOf(page, '')).toEqual([]);
		await handle(page, KEYS).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('status')).toContainText('Keys and alarm lifted');
		expect(errors).toEqual([]);
	});

test('rows move and fade alone, and nothing repeats', async ({ page }) => {
	await openList(page);
	await page.evaluate(() => {
		const { animate } = Element.prototype;
		const seen: Array<{ properties: string[]; iterations: number | undefined }> = [];
		Element.prototype.animate = function (...options) {
			const animation = animate.apply(this, options);
			const { effect } = animation;
			if (effect instanceof KeyframeEffect)
				seen.push({
					properties: effect
						.getKeyframes()
						.flatMap((frame) => Object.keys(frame))
						.filter((key) => !/offset|easing|composite/i.test(key)),
					iterations: effect.getTiming().iterations
				});
			return animation;
		};
		Object.assign(window, { seen });
	});
	const move = await lift(page, FLOOR);
	await move(150);
	await page.mouse.up();
	await button(page, 'Add').click();
	await expect(page.getByRole('listitem')).toHaveCount(6);
	const seen: Array<{ properties: string[]; iterations: number }> = await page.evaluate(() =>
		Reflect.get(window, 'seen')
	);
	expect(new Set(seen.flatMap(({ properties }) => properties))).toEqual(
		new Set(['transform', 'opacity'])
	);
	expect(new Set(seen.map(({ iterations }) => iterations))).toEqual(new Set([1]));
});

test.describe('on a phone', () => {
	test.use(PHONE satisfies BrowserContextOptions);

	const fingerOn = async (page: Page, browserName: string, x: number, y: number) => {
		if (browserName === 'chromium') {
			const finger = await page.context().newCDPSession(page);
			const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
				finger.send('Input.dispatchTouchEvent', {
					type,
					touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
				});
			await touch('touchStart', y);
			return { move: (y: number) => touch('touchMove', y), end: () => touch('touchEnd', y) };
		}
		const target = await page.evaluateHandle(
			([x, y]) => document.elementFromPoint(x, y) ?? document.body,
			[x, y] as const
		);
		let at = y;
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
				{ type, x, y: at }
			);
		await point('pointerdown');
		return {
			move: (y: number) => {
				at = y;
				return point('pointermove');
			},
			end: () => point('pointerup')
		};
	};

	test('a finger drags a row by its handle, and the page stays', async ({ page, browserName }) => {
		await openList(page, 12);
		const start = await placeOf(page, FLOOR);
		const { x, y } = await middleOf(page, FLOOR);
		const finger = await fingerOn(page, browserName, x, y);
		for (const down of [10, 40, 80, 120, 150]) await finger.move(y + down);
		await expect.poll(async () => (await placeOf(page, FLOOR)).top - start.top).toBeCloseTo(150, 0);
		await finger.end();
		await expect.poll(async () => (await names(page)).indexOf(FLOOR)).toBeGreaterThan(1);
		expect(await page.evaluate(() => scrollY)).toBe(0);
	});

	test('a finger beside the handle scrolls the page and lifts nothing', async ({
		page,
		browserName
	}) => {
		await openList(page, 24);
		const before = await names(page);
		const box = await row(page, 'Reading room').getByText('Reading room').boundingBox();
		if (!box) throw new Error('the row has no name');
		const [x, y] = [box.x + 10, box.y + 5];
		const finger = await fingerOn(page, browserName, x, y);
		for (const up of [10, 40, 80, 120, 160]) await finger.move(y - up);
		await finger.end();
		if (browserName === 'chromium')
			await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(80);
		const touchAction = (node: Element) => getComputedStyle(node).touchAction;
		expect(await row(page, 'Reading room').evaluate(touchAction)).toBe('auto');
		expect(await handle(page, 'Reading room').evaluate(touchAction)).toBe('none');
		expect(await names(page)).toEqual(before);
	});

	test('a finger has 44 px on the handle and on each step', async ({ page }) => {
		await openList(page);
		const { x, y } = await middleOf(page, FLOOR);
		const hits = await page.evaluate(
			([x, y]) =>
				[
					[-21, 0],
					[21, 0],
					[0, -21],
					[0, 21]
				].map(([right = 0, down = 0]) =>
					document
						.elementFromPoint(x + right, y + down)
						?.closest('button')
						?.getAttribute('aria-label')
				),
			[x, y] as const
		);
		expect(hits).toEqual(Array.from({ length: 4 }, () => `Move ${FLOOR}`));
		await page.touchscreen.tap(x, y);
		for (const name of ['Up', 'Down', 'Put back', 'Place here']) {
			const box = await button(page, name).boundingBox();
			expect(Math.min(box?.width ?? 0, box?.height ?? 0), name).toBeGreaterThanOrEqual(44);
		}
	});

	test('taps on two handles move a row, and taps on the steps move, place and put back', async ({
		page
	}) => {
		await openList(page);
		const status = page.getByRole('status');
		await handle(page, HARBOUR).tap();
		await handle(page, RULES).tap();
		await expect.poll(() => names(page)).toEqual([FLOOR, RULES, HARBOUR, KEYS, WORKSHOP]);
		await expect(button(page, 'Up')).toHaveCount(0);

		await handle(page, KEYS).tap();
		await button(page, 'Up').tap();
		await button(page, 'Up').tap();
		await expect(status).toHaveText('Keys and alarm moved. Place 2 of 5');
		await button(page, 'Down').tap();
		await expect(status).toHaveText('Keys and alarm moved. Place 3 of 5');
		await button(page, 'Place here').tap();
		await expect(status).toHaveText('Keys and alarm placed. Place 3 of 5');
		await expect.poll(() => names(page)).toEqual([FLOOR, RULES, KEYS, HARBOUR, WORKSHOP]);
		await expect(handle(page, KEYS)).toBeFocused();

		await handle(page, KEYS).tap();
		await button(page, 'Down').tap();
		await button(page, 'Put back').tap();
		await expect(status).toHaveText('Keys and alarm put back. Place 3 of 5');
		await expect(handle(page, KEYS)).toBeFocused();
		await expect(button(page, 'Up')).toHaveCount(0);
		expect(await names(page)).toEqual([FLOOR, RULES, KEYS, HARBOUR, WORKSHOP]);
	});
});

test('the keys work on a step as on the handle', async ({ page }) => {
	await openList(page);
	const status = page.getByRole('status');
	await handle(page, KEYS).focus();
	await page.keyboard.press('Enter');
	await button(page, 'Up').focus();
	await page.keyboard.press('Enter');
	await expect(status).toHaveText('Keys and alarm moved. Place 3 of 5');
	await page.keyboard.press('ArrowUp');
	await expect(status).toHaveText('Keys and alarm moved. Place 2 of 5');
	await page.keyboard.press('Escape');
	await expect(status).toHaveText('Keys and alarm put back. Place 4 of 5');
	await expect(handle(page, KEYS)).toBeFocused();
});
