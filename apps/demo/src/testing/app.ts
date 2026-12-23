import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import * as TestClock from 'effect/testing/TestClock';
import { Command, Component, QueryPersistence, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { App } from '../App.ts';
import { ReadBookingPage } from '../bookings/reads.ts';
import { DemoApi } from '../demo.ts';
import { AppRoute } from '../routes.ts';

const SessionMessage = UiSchema.TaggedEnum({ ClickedSave: {}, Saved: {} });

class Save extends Command.Service<Save>()('testing/Save', {
	success: SessionMessage,
	invalidates: () => [ReadBookingPage]
}) {
	static readonly layer = this.toLayer(() => Effect.succeed(SessionMessage.Saved()));
}

const Session = Html.component({
	name: 'Session',
	props: Schema.Struct({ route: AppRoute }),
	model: Schema.Null,
	message: SessionMessage
})
	.make({
		init: () => null,
		update: { ClickedSave: ($) => $.run(Save.make({})), Saved: () => null },
		view: (h) =>
			h.div(
				h.button.on('click', SessionMessage.ClickedSave()).children('Save'),
				App(h, { props: h.props })
			)
	})
	.pipe(Component.provide(Save.layer));

export const button = (name: string) => HtmlLocator.role('button', { name });
export const searchField = HtmlLocator.label('Search bookings');

interface Sent {
	readonly tag: string;
	readonly input: Readonly<Record<string, unknown>>;
}

export const visit = Effect.fn(function* (
	api: string,
	options: {
		readonly url?: string;
		readonly store?: KeyValueStore.KeyValueStore;
		readonly held?: boolean;
	} = {}
) {
	const history = Router.memoryHistory(options.url ?? '/bookings');
	const sent: Sent[] = [];
	let gate = Promise.withResolvers<void>();
	if (!options.held) gate.resolve();
	const recordingFetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const { tag, payload } = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array));
		sent.push({ tag, input: payload.input });
		await gate.promise;
		return fetch(input, init);
	};
	const context = yield* Layer.build(
		Layer.mergeAll(
			Router.memory({ routes: AppRoute, history }),
			DemoApi.layerClientHttp(api).pipe(
				Layer.provide(FetchHttpClient.layer),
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
	const play = yield* inApp(HtmlPlay.make(Session, Router.props(AppRoute)));
	const settled = inApp(TestHost.settle);
	const rows = () =>
		play.root.all(Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))).map(Locator.textOf);
	return {
		...play,
		history,
		settled,
		rows,
		answered: Effect.gen(function* () {
			gate.resolve();
			do {
				yield* Effect.promise(() => pause(1));
				yield* settled;
			} while (play.root.pending().length > 0);
		}),
		hold: Effect.sync(() => {
			gate = Promise.withResolvers();
		}),
		codes: () => rows().map((text) => /^BK-(\d+?)(?=\D)/.exec(text)?.[1] ?? text),
		inputs: (tag: string) =>
			sent
				.splice(0)
				.filter((request) => request.tag === tag)
				.map(({ input }) => input),
		setVisible: (visible: boolean) => inApp(TestHost.setVisible(visible)),
		wait: (duration: '1 millis' | '299 millis' | '300 millis' | '1 second' | '2 seconds') =>
			Effect.andThen(inApp(TestClock.adjust(duration)), settled)
	};
});
