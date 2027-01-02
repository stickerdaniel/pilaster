import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import * as Layer from 'effect/Layer';
import * as Scheduler from 'effect/Scheduler';
import * as Stream from 'effect/Stream';
import { noteCommits, type Receipt } from './rows.ts';

const ownTime = Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler()).pipe(
	Context.add(Clock.Clock, Clock.Clock.defaultValue())
);

export const Underway = Context.Reference<(tag: string) => () => void>('testing/Underway', {
	defaultValue: () => () => () => {}
});

const answeredBeside = (tag: string, answer: unknown, line: Latch.Latch) => {
	if (Effect.isEffect(answer))
		return Effect.andThen(
			Latch.await(line),
			Effect.acquireUseRelease(
				Effect.map(Underway, (begin) => begin(tag)),
				() => Effect.provideContext(answer, ownTime),
				(end) => Effect.sync(end)
			)
		);
	if (Stream.isStream(answer))
		return Stream.unwrap(Effect.as(Latch.await(line), Stream.provideContext(answer, ownTime)));
	return answer;
};

const beside = <Call>(tag: string, served: Call, line: Latch.Latch): Call => {
	if (typeof served !== 'function') return served;
	const call = (...sent: readonly unknown[]) => answeredBeside(tag, served(...sent), line);
	const parts = Object.entries(served).map(([name, part]) => [
		name,
		beside(`${tag}.${name}`, part, line)
	]);
	return Object.assign(call, Object.fromEntries(parts)) as Call;
};

type Send = (
	...sent: readonly unknown[]
) => Effect.Effect<{ readonly commits: readonly Receipt[] }, unknown, unknown>;

interface Served<Id, Client, R> {
	readonly commands: ReadonlyArray<{ readonly tag: string }>;
	readonly Client: Context.Service<Id, Client>;
	readonly layerClientInProcess: Layer.Layer<Id, never, R>;
}

export const besideThePage = <Id, Client extends object, R, Services>(
	api: Served<Id, Client, R>,
	services: Context.Context<Services>,
	line = Latch.makeUnsafe(true)
) => {
	const tags = new Set(api.commands.map(({ tag }) => tag));
	const noting =
		(send: Send): Send =>
		(...sent) =>
			Effect.tap(send(...sent), ({ commits }) => Effect.sync(() => noteCommits(services, commits)));
	return Layer.effect(
		api.Client,
		Effect.map(
			api.Client,
			(client) =>
				Object.fromEntries(
					Object.entries(client).map(([name, call]) => [
						name,
						beside(name, tags.has(name) ? noting(call) : call, line)
					])
				) as Client
		)
	).pipe(Layer.provide(api.layerClientInProcess), Layer.provide(Layer.succeedContext(services)));
};
