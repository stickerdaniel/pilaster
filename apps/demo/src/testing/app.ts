import { setTimeout as pause } from 'node:timers/promises';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpClient from 'effect/http/HttpClient';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as TestClock from 'effect/testing/TestClock';
import { QueryPersistence, Router } from 'effect/ui';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { actAs } from '../acting.ts';
import { App } from '../App.ts';
import { DemoApi } from '../demo.ts';
import { AppRoute } from '../routes.ts';

export const button = (name: string) => HtmlLocator.role('button', { name });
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

const TOAST_TIMER = 'WaitBeforeDismissal';

const HttpClientWithTime = Layer.effect(
	HttpClient.HttpClient,
	Effect.map(
		HttpClient.HttpClient,
		HttpClient.tap(() => TestClock.adjust('1 millis'))
	)
).pipe(Layer.provide(FetchHttpClient.layer));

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
		readonly person?: string;
		readonly renamed?: Readonly<Record<string, string>>;
	} = {}
) {
	const history = Router.memoryHistory(options.url ?? '/bookings');
	const sent: Sent[] = [];
	let held: readonly string[] | undefined = options.held ? READS : undefined;
	let gate = Promise.withResolvers<void>();
	let running = 0;
	const recordingFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const message = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array));
		const { tag, payload } = message;
		sent.push({ tag, input: payload.input, commandId: payload.commandId });
		if (held?.includes(tag)) await gate.promise;
		running += 1;
		try {
			const renamed = { ...message, tag: options.renamed?.[tag] ?? tag };
			const response = await fetch(input, { ...init, body: `${JSON.stringify(renamed)}\n` });
			return new Response(await response.text(), response);
		} finally {
			running -= 1;
		}
	};
	const context = yield* Layer.build(
		Layer.mergeAll(
			Router.memory({ routes: AppRoute, history }),
			DemoApi.layerClientHttp(api).pipe(
				Layer.provide([HttpClientWithTime, actAs(options.person ?? '1')]),
				Layer.provide(Layer.succeed(FetchHttpClient.Fetch, recordingFetch as typeof fetch))
			),
			QueryPersistence.layerKvs({ prefix: 'demo', maxAge: '30 days' }).pipe(
				Layer.provide(
					options.store
						? Layer.succeed(KeyValueStore.KeyValueStore, options.store)
						: KeyValueStore.layerMemory
				)
			)
		).pipe(Layer.provideMerge(TestHost.layer()), Layer.provideMerge(TestClock.layer()))
	);
	const inApp = Effect.provideContext(context);
	const router = Context.get(context, Router.Router);
	yield* inApp(TestClock.setTime(Date.now()));
	const play = yield* inApp(HtmlPlay.make(App, Router.props(AppRoute)));
	const settled = inApp(TestHost.settle);
	const rows = () =>
		play.root.all(Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))).map(Locator.textOf);
	const quiet = (isQuiet: () => boolean) =>
		Effect.gen(function* () {
			let rounds = 0;
			while (rounds < 3) {
				yield* Effect.promise(() => pause(1));
				yield* settled;
				rounds = isQuiet() ? rounds + 1 : 0;
			}
		});
	const isAnswered = () =>
		running === 0 &&
		play.root.pending().every((task) => 'name' in task && task.name === TOAST_TIMER);
	return {
		...play,
		history,
		settled,
		rows,
		progressed: quiet(() => running === 0),
		answered: Effect.suspend(() => {
			held = undefined;
			gate.resolve();
			return quiet(isAnswered);
		}),
		hold: (tags = READS) =>
			Effect.sync(() => {
				held = tags;
				gate = Promise.withResolvers();
			}),
		codes: () => rows().map((text) => /^BK-(\d+?)(?=\D)/.exec(text)?.[1] ?? text),
		rowOf: (id: string) => rows().find((text) => text.startsWith(`BK-${id}`)),
		point: (href: string) => Effect.andThen(router.intent(href), settled),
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
		setVisible: (visible: boolean) => inApp(TestHost.setVisible(visible)),
		wait: (
			duration: '1 millis' | '250 millis' | '299 millis' | '300 millis' | '1 second' | '2 seconds'
		) => Effect.andThen(inApp(TestClock.adjust(duration)), settled)
	};
});
