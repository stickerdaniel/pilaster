import { setTimeout as pause } from 'node:timers/promises';
import * as Context from 'effect/Context';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as TestClock from 'effect/testing/TestClock';
import { Query, Router, type Component, type Route } from 'effect/ui';
import { HtmlMount, type Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay, TestFiles, TestMediaQueries } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { vi } from 'vitest';
import { themesLive } from '#repo/components/internal';
import {
	AT_WORK,
	AtWork,
	SessionGate,
	sessionNow,
	Sessions,
	SignIn,
	TabEvents,
	type SessionOptions
} from '#repo/ui/internal';
import { CurrentPerson, SessionEnded } from '../acting.ts';
import { ChoosePerson } from '../ChoosePerson.ts';
import { ApiUrl } from '../connection.ts';
import { AppRoute, DemoSessions, HOME, pages, type pagesWith } from '../pages.ts';
import { Underway } from './beside-the-page.ts';
import { signedInAs } from './signed-in.ts';

export const button = (name: string) => HtmlLocator.role('button', { name });
export const badge = Locator.and(
	Locator.attr('data-slot', 'badge'),
	Locator.not(Locator.inside(Locator.tag('li'), Locator.attr('data-slot', 'badge')))
);
export const searchField = HtmlLocator.label('Search bookings');
export const surface = Locator.and(
	HtmlLocator.role('dialog'),
	Locator.not(Locator.attr('data-slot', 'toast'))
);
const READS: readonly string[] = [
	'BookingPage',
	'BookingCount',
	'BookingLastPage',
	'BookingRecord'
];

const READ_ONLY = Locator.attr('readonly');

const KEY =
	/^(.|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|Page(Up|Down)|Arrow(Up|Down|Left|Right)|F\d+)$/u;

const WAITS_FOR_TIME = ['WaitBeforeDismissal', 'ui/RefreshWaiting'];

const WITH_SHIFT: Html.PointerPayload = {
	button: 0,
	x: 0,
	y: 0,
	shift: true,
	ctrl: false,
	alt: false,
	meta: false,
	pointerId: 1,
	pointerType: 'mouse'
};

const PATIENCE = '50 seconds';
const STUCK = { rounds: 200, millis: 5000 };

const WORK = [
	Locator.attr(AT_WORK),
	surface,
	HtmlLocator.role('menu'),
	HtmlLocator.role('listbox')
];

const observedHttpClient = (observe: (cache: Query.Cache['Service']) => void) =>
	Layer.effect(
		HttpClient.HttpClient,
		Effect.map(
			HttpClient.HttpClient,
			HttpClient.tap(() =>
				Effect.andThen(
					Effect.map(Effect.serviceOption(Query.Cache), Option.map(observe)),
					TestClock.adjust('1 millis')
				)
			)
		)
	).pipe(Layer.provide(FetchHttpClient.layer));

interface Stored<Args, A, E> {
	readonly peek: (args: Args) => Effect.Effect<AsyncResult.AsyncResult<A, E>, never, Query.Cache>;
}

export const storageOver = (entries: Map<string, string>): Storage => ({
	get length() {
		return entries.size;
	},
	clear: () => entries.clear(),
	getItem: (key) => entries.get(key) ?? null,
	key: (index) => [...entries.keys()][index] ?? null,
	removeItem: (key) => void entries.delete(key),
	setItem: (key, value) => void entries.set(key, value)
});

interface Sent {
	readonly tag: string;
	readonly input: Readonly<Record<string, unknown>>;
	readonly commandId?: string;
}

export const visit = Effect.fn(function* (
	api: string,
	options: {
		readonly url?: string;
		readonly store?: KeyValueStore.KeyValueStore;
		readonly held?: boolean;
		readonly person?: string | null;
		readonly signedIn?: Map<string, string>;
		readonly renamed?: Readonly<Record<string, string>>;
		readonly changed?: {
			readonly asked?: (body: string) => string;
			readonly answered?: (body: string, tag: string) => string;
		};
		readonly views?: Pick<ReturnType<typeof pagesWith>, 'layer'> & {
			readonly routes: Route.AnyUnion;
		};
		readonly signIn?: Component.Mountable<typeof SignIn.props.Type, never, Sessions>;
		readonly atSignIn?: Pick<SessionOptions, 'title' | 'logo' | 'texts'>;
		readonly measured?: boolean;
		readonly wide?: boolean;
	} = {}
) {
	const history = Router.memoryHistory(options.url ?? '/bookings');
	const routes = options.views?.routes ?? AppRoute;
	const tabEvents = new EventTarget();
	const sent: Sent[] = [];
	const watched: string[] = [];
	let held: readonly string[] | undefined = options.held ? READS : undefined;
	let gate = Promise.withResolvers<void>();
	const running: string[] = [];
	const isOver = (tag: string) => void running.splice(running.indexOf(tag), 1);
	let delayed:
		{ readonly tag: string; readonly caught: () => void; readonly late: Promise<void> } | undefined;
	const recordingFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const message = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array));
		const { tag, payload } = message;
		if (tag.endsWith('.watch')) {
			watched.push(payload.key);
			return fetch(input, init);
		}
		sent.push({ tag, input: payload.input, commandId: payload.commandId });
		if (held?.includes(tag)) await gate.promise;
		running.push(tag);
		try {
			const renamed = { ...message, tag: options.renamed?.[tag] ?? tag };
			const { asked, answered } = options.changed ?? {};
			const text = JSON.stringify(renamed);
			const asking = { ...init, body: `${asked?.(text) ?? text}\n` };
			const response = await fetch(input, asking);
			const answer = await response.text();
			const body = answered?.(answer, tag) ?? answer;
			if (delayed && delayed.tag === tag) {
				const { caught, late } = delayed;
				delayed = undefined;
				isOver(tag);
				caught();
				await late;
				running.push(tag);
			}
			return new Response(body, response);
		} finally {
			isOver(tag);
		}
	};
	const { person = '1' } = options;
	let isAtWork = () => false;
	let cache: Query.Cache['Service'] | undefined;
	const signedIn = options.signedIn ?? new Map<string, string>();
	if (person !== null && signedIn.size === 0) signedIn.set('session', signedInAs(person));
	const context = yield* Layer.build(
		Layer.merge((options.views ?? pages).layer, SignIn.toLayer(options.signIn ?? ChoosePerson))
			.pipe(
				Layer.provideMerge(
					(options.atSignIn
						? Sessions.layer({
								ended: SessionEnded,
								home: HOME,
								person: CurrentPerson,
								...options.atSignIn
							})
						: DemoSessions
					).pipe(Layer.provide(KeyValueStore.layerStorage(() => storageOver(signedIn))))
				),
				Layer.provideMerge(themesLive),
				Layer.provideMerge(
					Layer.mergeAll(
						Router.memory({ routes, history, restore: false }),
						Layer.succeed(ApiUrl, api),
						Layer.succeed(TabEvents, tabEvents),
						Layer.succeed(AtWork, () => isAtWork()),
						Layer.succeed(Underway, (tag) => {
							running.push(tag);
							return () => isOver(tag);
						}),
						observedHttpClient((used) => {
							cache = used;
						}).pipe(
							Layer.provideMerge(
								Layer.succeed(FetchHttpClient.Fetch, recordingFetch as typeof fetch)
							)
						),
						options.store
							? Layer.succeed(KeyValueStore.KeyValueStore, options.store)
							: KeyValueStore.layerMemory
					)
				)
			)
			.pipe(
				Layer.provideMerge(
					options.measured || options.wide !== undefined ? TestMediaQueries.layer : Layer.empty
				),
				Layer.provideMerge(TestHost.layer()),
				Layer.provideMerge(TestFiles.layer),
				Layer.provideMerge(TestClock.layer())
			)
	);
	const inApp = Effect.provideContext(context);
	const router = Context.get(context, Router.Router);
	const scope = yield* Effect.scope;
	let ahead = 0;
	yield* inApp(TestClock.setTime(Date.now()));
	const setWide = (wide: boolean) =>
		Effect.provideContext(
			TestMediaQueries.set('(min-width: 1100px)', wide),
			context as unknown as Context.Context<TestMediaQueries.TestMediaQueries>
		);
	if (options.wide) yield* setWide(true);
	const play = yield* inApp(HtmlPlay.make(SessionGate, sessionNow));
	isAtWork = () => WORK.some((where) => play.root.all(where).length > 0);
	const settled = inApp(TestHost.settle);
	yield* settled;
	const rows = () =>
		play.root.all(Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))).map(Locator.textOf);
	const turn = Effect.andThen(
		Effect.promise(() => pause(1)),
		settled
	);
	const clock = yield* inApp(TestClock.testClockWith(Effect.succeed));
	const asleep = () => {
		const { timestamp, sleeps } = clock.stateUnsafe();
		const [next] = sleeps;
		return next && `${sleeps.length} asleep, the next one for ${next[0] - timestamp} ms`;
	};
	const standing = () =>
		[
			`the address is ${history.entries()[history.index()]}`,
			`without an answer: ${running.join(', ') || 'nothing'}`,
			`pages ahead: ${ahead}`,
			`held: ${held?.join(', ') ?? 'nothing'}`,
			`delayNext waits for: ${delayed?.tag ?? 'nothing'}`,
			`tasks: ${
				play.root
					.pending()
					.map((task) => ('name' in task ? task.name : task._tag))
					.join(', ') || 'none'
			}`,
			`clock of the test: ${asleep() ?? 'nobody sleeps'}`
		].join('; ');
	const patiently = <A, E>(waiting: Effect.Effect<A, E>) =>
		Effect.timeoutOrElse(waiting, {
			duration: PATIENCE,
			orElse: () =>
				Effect.die(new Error(`The page got no further within ${PATIENCE}: ${standing()}`))
		});
	const until = (reached: Effect.Effect<void>) =>
		patiently(Effect.raceFirst(reached, Effect.forever(turn)));
	const eventually = (isTrue: () => boolean) =>
		until(
			Effect.promise(async () => {
				while (!isTrue()) await pause(2);
			})
		);
	const pass = (duration: Duration.Input) => until(inApp(TestClock.adjust(duration)));
	const lateCode = Effect.promise(() => vi.dynamicImportSettled());
	const quiet = (isQuiet: () => boolean) =>
		patiently(
			Effect.gen(function* () {
				let rounds = 0;
				let still = { rounds: 0, since: performance.now(), sent: sent.length, at: standing() };
				while (rounds < 3) {
					yield* lateCode;
					yield* turn;
					rounds = isQuiet() ? rounds + 1 : 0;
					const at = standing();
					if (rounds > 0 || at !== still.at || sent.length !== still.sent)
						still = { rounds: 0, since: performance.now(), sent: sent.length, at };
					still.rounds += 1;
					const isStuck =
						still.rounds > STUCK.rounds && performance.now() - still.since > STUCK.millis;
					if (isStuck && running.length === 0 && asleep())
						yield* Effect.die(
							new Error(
								`The page waits for the clock of the test. Move it with session.wait: ${at}`
							)
						);
				}
			})
		);
	const progressed = quiet(() => running.length === 0);
	const release = Effect.sync(() => {
		held = undefined;
		gate.resolve();
	});
	const isAnswered = () =>
		running.length === 0 &&
		ahead === 0 &&
		play.root.pending().every((task) => 'name' in task && WAITS_FOR_TIME.includes(task.name));
	return {
		...play,
		play,
		type: (where: Locator.Locator, text: string) =>
			Effect.suspend(() =>
				play.root.all(Locator.and(where, READ_ONLY)).length > 0
					? Effect.die(new Error('Nobody can type into this input, because it is read-only'))
					: play.type(where, text)
			),
		press: (...[key, details]: Parameters<typeof play.press>) =>
			Effect.suspend(() =>
				KEY.test(key)
					? play.press(key, details)
					: Effect.die(
							new Error(`"${key}" is no key. Click a button, or call pressButton of the helper`)
						)
			),
		clickWithShift: (where: Locator.Locator) =>
			Effect.suspend(() => {
				const [node] = play.root.all(where).flatMap((node) => ('attrs' in node ? [node] : []));
				if (!node) return Effect.die(new Error(`Nothing matches ${where.description}`));
				Locator.fire(node, 'click', WITH_SHIFT);
				return settled;
			}),
		history,
		tabEvents,
		watched,
		cached: <Args, A, E>(query: Stored<Args, A, E>, args: Args) =>
			Effect.suspend(() =>
				cache
					? Effect.provideService(query.peek(args), Query.Cache, cache)
					: Effect.die(new Error('nothing was read yet'))
			),
		settled,
		setWide: (wide: boolean) => Effect.andThen(setWide(wide), settled),
		delayNext: (tag: string) =>
			Effect.sync(() => {
				const [caught, late] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
				delayed = { tag, caught: caught.resolve, late: late.promise };
				return {
					caught: Effect.promise(() => caught.promise),
					release: Effect.sync(() => late.resolve())
				};
			}),
		rows,
		until,
		eventually,
		progressed,
		release,
		answered: Effect.andThen(release, quiet(isAnswered)),
		streamed: Effect.gen(function* () {
			yield* pass('500 millis');
			yield* Effect.promise(() => pause(200));
			yield* quiet(isAnswered);
		}),
		hold: (tags = READS) =>
			Effect.sync(() => {
				held = tags;
				gate = Promise.withResolvers();
			}),
		codes: () => rows().map((text) => /^BK-(\d+?)(?=\D)/.exec(text)?.[1] ?? text),
		rowOf: (id: string) => rows().find((text) => text.startsWith(`BK-${id}`)),
		point: (href: string) =>
			Effect.gen(function* () {
				yield* router.intent(href);
				const route = Option.getOrThrow(routes.parse(href));
				ahead += 1;
				yield* router
					.awaitPrefetch(route)
					.pipe(Effect.ensuring(Effect.sync(() => void (ahead -= 1))), Effect.forkIn(scope));
				yield* settled;
			}),
		follow: (href: string) => Effect.andThen(router.navigate(href), settled),
		pick: (id: string, action: string) =>
			Effect.gen(function* () {
				yield* play.click(button(`Actions for BK-${id}`));
				yield* play.click(HtmlLocator.role('menuitem', { name: action }));
			}),
		inputs: (tag: string) =>
			sent
				.splice(0)
				.filter((request) => request.tag === tag)
				.map(({ input }) => input),
		commandIds: (tag: string) =>
			sent.filter((request) => request.tag === tag).map(({ commandId }) => commandId),
		choose: (files: readonly File[]) => Effect.andThen(inApp(TestFiles.choose(files)), settled),
		setVisible: (visible: boolean) => inApp(TestHost.setVisible(visible)),
		setOnline: (online: boolean) => inApp(TestHost.setOnline(online)),
		wait: (
			duration:
				| '1 millis'
				| '250 millis'
				| '299 millis'
				| '300 millis'
				| '1 second'
				| '2 seconds'
				| '5 seconds'
				| '10 seconds'
				| '15 seconds'
				| '20 seconds'
				| '30 seconds'
				| '1 minute'
				| '10 minutes'
				| '1 hour'
		) => progressed.pipe(Effect.andThen(pass(duration)), Effect.andThen(turn))
	};
});

const unread = Locator.inside(
	Locator.attr('data-slot', 'run'),
	Locator.attr('data-slot', 'skeleton')
);

export const bringIntoView = (
	{ play }: Pick<Effect.Success<ReturnType<typeof visit>>, 'play'>,
	place = 0
) =>
	play.mounted(
		Locator.make(`unread result ${place}`, (root) =>
			Locator.all(root, unread).slice(place, place + 1)
		),
		HtmlMount.OnScreen,
		true
	);

export const endingFor = (query: string) => {
	let isOver = false;
	const refused =
		'"exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"NotAllowed"}}]}}';
	return {
		end: () => void (isOver = true),
		answered: (body: string, tag: string) =>
			isOver && tag === query ? body.replace(/"exit":\{"_tag":"Success".*\}\}/s, refused) : body
	};
};

export const headOf = ({ root }: Pick<Effect.Success<ReturnType<typeof visit>>, 'root'>) =>
	root
		.all(HtmlLocator.role('alertdialog'))
		.flatMap((node) =>
			'attrs' in node ? [node.attrs?.['aria-labelledby'], node.attrs?.['aria-describedby']] : []
		)
		.flatMap((id) => (id ? [root.all(Locator.attr('id', id)).map(Locator.textOf).join()] : []));
