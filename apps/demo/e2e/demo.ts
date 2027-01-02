import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	expect,
	type Browser,
	type Locator,
	type Page,
	type Request,
	type Route
} from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { threeBookings, type FixtureSet } from '../src/fixtures.ts';
import { generateRecords } from '../src/testing/records.ts';
import { startDemo } from '../src/testing/server.ts';
import { signedInAs, signedInOnBoard } from '../src/testing/signed-in.ts';
import { DIST } from '../src/testing/dist.ts';
import { test as base } from './day.ts';
import { stall } from './stall.ts';

const ORIGIN = 'http://localhost';
export const EDITOR = 'ProseMirror';
const LATE = Number(process.env['STALL'] ?? 0);
const LAST_REQUEST_WITHIN = 5000;

export const { set, quotedSet, manifest } = Effect.runSync(generateRecords());
export const three = threeBookings(set);

export type Demo = Effect.Success<ReturnType<typeof startDemo>>;

type Start = (bookings: FixtureSet) => Promise<Demo>;

const endRoutes = (browser: Browser) =>
	Promise.allSettled(
		browser
			.contexts()
			.flatMap((context) => [context, ...context.pages()])
			.map((routed) => routed.unrouteAll({ behavior: 'ignoreErrors' }))
	);

interface Hold {
	readonly name: string;
	isMet: boolean;
}

const holds: Hold[] = [];
const watched = new WeakSet<Page>();
const names = new WeakMap<object, string>();

type Handle = Parameters<Page['route']>[1];

const named = <A extends object>(name: string, held: A) => {
	names.set(held, name);
	return held;
};

const watchRoutes = (page: Page) => {
	if (watched.has(page)) return;
	watched.add(page);
	const setRoute = page.route.bind(page);
	const endRoute = page.unroute.bind(page);
	const watching = new Map<Handle, Handle[]>();
	page.route = (address, handle, options) => {
		const name = names.get(handle) ?? names.get(Object(address)) ?? String(address);
		const hold: Hold = { name, isMet: false };
		holds.push(hold);
		const watch: Handle = (route, request) => {
			let isPassedOn = false;
			const { continue: proceed, fallback } = route;
			route.continue = (changes) => {
				isPassedOn ||= !changes;
				return proceed.call(route, changes);
			};
			route.fallback = (changes) => {
				isPassedOn ||= !changes;
				return fallback.call(route, changes);
			};
			const handled: unknown = handle(route, request);
			hold.isMet ||= !isPassedOn;
			return handled;
		};
		watching.set(handle, [...(watching.get(handle) ?? []), watch]);
		return setRoute(address, watch, options);
	};
	page.unroute = async (address, handle) => {
		const ended = handle ? (watching.get(handle) ?? []) : [undefined];
		for (const watch of ended) await endRoute(address, watch);
	};
};

const unmet = (among: readonly Hold[]) =>
	among.filter(({ isMet }) => !isMet).map(({ name }) => name);

export const unmetHolds = () => unmet(holds.splice(0));

const eachHoldIsMet = async () =>
	expect
		.poll(() => unmet(holds), {
			message: 'The test holds these and nothing asked for them',
			timeout: LAST_REQUEST_WITHIN
		})
		.toEqual([]);

export const serve = async (browser: Browser, use: (start: Start) => Promise<void>) => {
	const scope = Scope.makeUnsafe();
	await use((bookings) =>
		Effect.runPromise(Effect.provideService(startDemo(bookings), Scope.Scope, scope))
	);
	await eachHoldIsMet().catch(() => undefined);
	await endRoutes(browser);
	await Effect.runPromise(Scope.close(scope, Exit.void));
};

const signIn = (page: Page, session: string) => {
	const id = crypto.randomUUID();
	return page.addInitScript(
		([opened, session]) => {
			if (sessionStorage.getItem(opened)) return;
			sessionStorage.setItem(opened, 'once');
			localStorage.setItem('admin/session', session);
		},
		[`opened ${id}`, session] as const
	);
};

const fileFor = (pathname: string, page = 'index.html') =>
	join(DIST, pathname.startsWith('/assets/') ? pathname : page);

export const codeWith = (text: string) =>
	named(text, ({ pathname }: URL) => {
		if (!/^\/assets\/.*\.js$/.test(pathname)) return false;
		return readFileSync(fileFor(pathname), 'utf8').includes(text);
	});

export const loadsOf = (page: Page, text: string) => {
	const isCode = codeWith(text);
	const loads: string[] = [];
	page.on('request', (request) => {
		if (isCode(new URL(request.url()))) loads.push(request.url());
	});
	return loads;
};

export const openBoard = async (
	page: Page,
	path: string,
	file = 'e2e/board.html',
	person = '1',
	origin = ORIGIN
) => {
	await signIn(page, signedInOnBoard(person));
	await page
		.context()
		.route(`${origin}/**`, (route) =>
			route.fulfill({ path: fileFor(new URL(route.request().url()).pathname, file) })
		);
	await page.goto(`${origin}${path}`);
	await page.evaluate(() => window.started);
};

const isStream = (request: Request) => /"tag":"\w+\.watch"/.test(request.postData() ?? '');

const RECORD_CODE = /\/assets\/record-[^/]+\.js$/;

const asksFor = (body: string, tags: readonly string[]) =>
	tags.some((tag) => body.includes(`"tag":"${tag}"`));

const settles = (page: Page, held: readonly string[]) => {
	const loading = new Set<Request>();
	let isLeaving = false;
	let changed = Date.now();
	const loaded: string[] = [];
	const ends = (request: Request) => {
		if (loading.delete(request)) changed = Date.now();
	};
	page.on('request', (request) => {
		if (isStream(request) || asksFor(request.postData() ?? '', held)) return;
		if (request.isNavigationRequest() && request.frame() === page.mainFrame()) isLeaving = true;
		loading.add(request);
		changed = Date.now();
	});
	page.on('framenavigated', (frame) => {
		if (!isLeaving || frame !== page.mainFrame()) return;
		loading.clear();
		isLeaving = false;
		changed = Date.now();
	});
	page.on('requestfinished', (request) => {
		loaded.push(request.url());
		ends(request);
	});
	page.on('requestfailed', ends);
	return (code = RECORD_CODE) =>
		expect
			.poll(
				() =>
					loaded.some((url) => code.test(url)) && loading.size === 0 && Date.now() - changed >= 500,
				{ intervals: [50] }
			)
			.toBe(true);
};

export const visit = (page: Page, path: string) => page.goto(new URL(path, page.url()).href);

export const open = async (
	page: Page,
	{ url }: Pick<Demo, 'url'>,
	options: {
		readonly path?: string;
		readonly held?: boolean | readonly string[];
		readonly person?: string;
		readonly editor?: () => Promise<'loads' | 'fails'>;
		readonly shape?: 'dialog' | 'panel' | undefined;
		readonly file?: string;
	} = {}
) => {
	await signIn(page, signedInAs(options.person ?? '1'));
	watchRoutes(page);
	const { held = false, shape, editor, path = '/bookings' } = options;
	const file = shape ? 'e2e/shaped.html' : options.file;
	const gates =
		held === false
			? []
			: await Promise.all((held === true ? [''] : held).map((tag) => holdBack(page, tag)));
	if (editor)
		await page.route(codeWith(EDITOR), async (route) =>
			(await editor()) === 'fails' ? route.abort() : route.continue()
		);
	if (shape) await page.addInitScript((shape) => sessionStorage.setItem('shape', shape), shape);
	if (file)
		await page.route(
			(address) => address.origin === url && !/^\/(api|assets)\//.test(address.pathname),
			(route) => route.fulfill({ path: join(DIST, file) })
		);
	const settled = settles(page, typeof held === 'boolean' ? [] : held);
	await page.goto(`${url}${path}`);
	return { answer: () => gates.forEach(({ release }) => release()), settled };
};

export const account = (page: Page) => page.locator('#sidebar button[aria-haspopup="menu"]');

export const signOut = async (page: Page) => {
	await account(page).click();
	await page.getByRole('menuitem', { name: 'Sign out' }).click();
};

export const holdBack = async (page: Page, tag: string, only = '') => {
	watchRoutes(page);
	const gate = Promise.withResolvers<void>();
	const held: string[] = [];
	await page.route(
		'**/api/',
		named(`${tag || 'any request'} ${only}`.trim(), async (route: Route) => {
			const asked = route.request().postData() ?? '';
			if ((!tag || asked.includes(`"tag":"${tag}"`)) && asked.includes(only)) {
				held.push(asked);
				await gate.promise;
			}
			await route.fallback();
		})
	);
	return { held, release: gate.resolve };
};

export const stopClock = async (page: Page) => {
	await page.clock.install();
	await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
};

export const sendAtOnce = async (page: Page, command: string, press: () => Promise<unknown>) => {
	const frames = await page.evaluateHandle(() => ({ requestAnimationFrame, cancelAnimationFrame }));
	await stopClock(page);
	await frames.evaluate((own) => void Object.assign(window, own));
	const sent = page.waitForRequest((request) =>
		(request.postData() ?? '').includes(`"tag":"${command}"`)
	);
	await Promise.all([sent, press()]);
	await page.clock.resume();
};

export const returnToTab = (page: Page) =>
	page.evaluate(() => {
		for (const state of ['hidden', 'visible']) {
			Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		}
	});

export const dialogIn = (page: Page) =>
	page.getByRole('dialog').and(page.locator(':not([data-slot=toast])'));

export const firstFocus = (page: Page) =>
	expect(page.locator('[role=dialog] :focus')).toHaveCount(1);

export const standsStill = async (page: Page) => {
	await expect(page.locator('[role=dialog][data-starting-style]')).toHaveCount(0);
	await expect(() =>
		page.evaluate(async () => {
			await Promise.all(
				[...document.querySelectorAll('[role=dialog]')]
					.flatMap((dialog) => dialog.getAnimations({ subtree: true }))
					.map(({ finished }) => finished)
			);
		})
	).toPass();
};

export const holdTasks = async (page: Page, from?: string, { framesRun = false } = {}) => {
	const given = { from, framesRun };
	await page.addInitScript(({ from, framesRun }) => {
		const SLOW_STEP = 10;
		const DIALOGS = ':is([role=dialog], [role=alertdialog])';
		const POPUPS = `:is(${DIALOGS}, [role=menu], [role=listbox])`;
		let armed = false;
		let waits = from !== undefined;
		let held: Array<() => void> | undefined;
		let isFree = false;
		const letGo = () => {
			const runs = held ?? [];
			held = undefined;
			for (const run of runs) run();
		};
		const orHold = (run: () => void) => (held ? void held.push(run) : run());
		const clock = performance.now.bind(performance);
		let ahead = 0;
		performance.now = () => clock() + (held ? (ahead += SLOW_STEP) : ahead);
		const opens = (target: EventTarget | null, those: string) => {
			if (!armed || !(target instanceof Element)) return;
			if (!target.matches(those) && !target.querySelector(those)) return;
			armed = false;
			held = [];
		};
		if ('scheduler' in window) {
			const post = Scheduler.prototype.postTask;
			Scheduler.prototype.postTask = function (this: Scheduler, run: () => void, options) {
				return post.call(this, () => orHold(run), options);
			} as typeof post;
		}
		const send = MessagePort.prototype.postMessage;
		MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
			orHold(() => send.call(this, message));
		};
		const frame = window.requestAnimationFrame.bind(window);
		if (!framesRun)
			window.requestAnimationFrame = (run) => frame((time) => orHold(() => run(time)));
		const raised = new Set<EventTarget | null>();
		addEventListener(
			'beforetoggle',
			(event) => {
				if (!(event instanceof ToggleEvent)) return;
				const { newState, target } = event;
				if (newState === 'open') return raised.has(target) || opens(target, POPUPS);
				raised.add(target);
				queueMicrotask(() => raised.delete(target));
			},
			true
		);
		new MutationObserver((changes) => {
			for (const { addedNodes } of changes) addedNodes.forEach((node) => opens(node, DIALOGS));
			if (!waits || from === undefined || !document.querySelector(from)) return;
			waits = false;
			held = [];
		}).observe(document, { subtree: true, childList: true, attributes: waits });
		const freeUntilPress = () => {
			isFree ||= held !== undefined;
			letGo();
		};
		for (const name of ['showPicker', 'click'] as const) {
			const opened = HTMLInputElement.prototype[name];
			HTMLInputElement.prototype[name] = function () {
				if (this.type === 'file')
					this.addEventListener('change', freeUntilPress, { capture: true, once: true });
				opened.call(this);
			};
		}
		for (const press of ['pointerdown', 'keydown'])
			addEventListener(
				press,
				() => {
					if (isFree) held = [];
					isFree = false;
				},
				true
			);
		addEventListener('hold', () => (armed = true));
		addEventListener('hold now', () => (held ??= []));
		addEventListener('release', (event) => {
			if (held ?? isFree) event.preventDefault();
			armed = isFree = false;
			letGo();
		});
	}, given);
	const tell = (name: 'hold' | 'hold now' | 'release') =>
		page.evaluate((name) => !dispatchEvent(new Event(name, { cancelable: true })), name);
	return {
		fromNow: () => tell('hold now'),
		fromNextPopup: () => tell('hold'),
		release: async () => expect(await tell('release'), 'The page was held until now').toBe(true)
	};
};

export const holdTasksFromLink = (page: Page) =>
	page.evaluate(() => {
		const push = history.pushState.bind(history);
		history.pushState = (...entry) => {
			history.pushState = push;
			push(...entry);
			dispatchEvent(new Event('hold now'));
		};
	});

export const drawn = (page: Page) =>
	page.evaluate(
		() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
	);

export const holdFrames = async (page: Page) => {
	const frames = await page.evaluateHandle(() => {
		const { requestAnimationFrame: draw, cancelAnimationFrame: cancel } = window;
		const held = new Map<number, FrameRequestCallback>();
		const BEYOND_THE_BROWSERS_OWN = 1_000_000;
		let id = BEYOND_THE_BROWSERS_OWN;
		window.requestAnimationFrame = (run) => {
			id += 1;
			held.set(id, run);
			return id;
		};
		window.cancelAnimationFrame = (id) => {
			if (!held.delete(id)) cancel(id);
		};
		const next = () => {
			const newest = id;
			for (const [at, run] of held) {
				if (at > newest) break;
				held.delete(at);
				run(performance.now());
			}
		};
		const release = () => {
			window.requestAnimationFrame = draw;
			next();
			window.cancelAnimationFrame = cancel;
		};
		return { next, release };
	});
	const isFocused = (target: Locator) =>
		target.evaluateAll((found) => found.includes(document.activeElement as HTMLElement));
	return {
		until: (target: Locator) =>
			expect(async () => {
				if (await isFocused(target)) return;
				await frames.evaluate(({ next }) => next());
				expect(await isFocused(target)).toBe(true);
			}).toPass({ intervals: [150] }),
		release: () => frames.evaluate(({ release }) => release())
	};
};

export const leaveAndReturn = (control: Locator) =>
	control.evaluate((node: HTMLElement) => {
		node.blur();
		node.focus();
	});

export const tabTo = async (target: Locator) => {
	for (let presses = 0; presses < 100; presses += 1) {
		const way = await target.evaluate((node) => {
			const at = document.activeElement ?? document.body;
			if (at === node) return null;
			const isBefore = at.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING;
			return isBefore ? 'Shift+Tab' : 'Tab';
		});
		if (way === null) return;
		await target.page().keyboard.press(way);
	}
	const passed = await target.evaluate(({ localName, role, ariaLabel }) =>
		[localName, role, ariaLabel].filter(Boolean).join(' ')
	);
	await expect(target, `The Tab key passes over: ${passed}`).toBeFocused();
};

export const placesIn = (page: Page, those = 'input, textarea, button, label, [role=textbox]') =>
	dialogIn(page).evaluate((dialog, those) => {
		dialog.scrollTo(0, 0);
		const seen = [...dialog.querySelectorAll<HTMLElement>(those)].filter((element) =>
			element.checkVisibility()
		);
		return seen.map((element) => {
			let [x, y] = [0, 0];
			for (
				let at: Element | null = element;
				at instanceof HTMLElement && at !== dialog;
				at = at.offsetParent
			) {
				x += at.offsetLeft;
				y += at.offsetTop;
			}
			const { offsetWidth, offsetHeight } = element;
			return { x, y, width: offsetWidth, height: offsetHeight };
		});
	}, those);

export const write = async (field: Locator, text: string) => {
	await firstFocus(field.page());
	await field.fill(text);
};

export const test = base.extend<{ few: Demo; start: Start }, { full: Demo }>({
	page: async ({ page }, use) => {
		holds.length = 0;
		watchRoutes(page);
		page.context().on('page', watchRoutes);
		if (LATE > 0) await stall(page, LATE);
		await use(page);
		if (test.info().status === 'passed') await eachHoldIsMet();
		for (const routed of [page, page.context()])
			void routed.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
	},
	full: [
		({ browser }, use) => serve(browser, async (start) => use(await start(quotedSet))),
		{ scope: 'worker', timeout: 60_000 }
	],
	few: ({ browser }, use) => serve(browser, async (start) => use(await start(three))),
	start: ({ browser }, use) => serve(browser, use)
});
