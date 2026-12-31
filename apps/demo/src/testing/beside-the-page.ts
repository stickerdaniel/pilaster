import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Scheduler from 'effect/Scheduler';
import * as Stream from 'effect/Stream';

const scheduler = new Scheduler.MixedScheduler();

const answeredBeside = (answer: unknown) => {
	if (Effect.isEffect(answer)) return Effect.provideService(answer, Scheduler.Scheduler, scheduler);
	if (Stream.isStream(answer)) return Stream.provideService(answer, Scheduler.Scheduler, scheduler);
	return answer;
};

const beside = <Call>(served: Call): Call => {
	if (typeof served !== 'function') return served;
	const call = (...sent: readonly unknown[]) => answeredBeside(served(...sent));
	const parts = Object.entries(served).map(([name, part]) => [name, beside(part)]);
	return Object.assign(call, Object.fromEntries(parts)) as Call;
};

interface Served<Id, Client, R> {
	readonly Client: Context.Service<Id, Client>;
	readonly layerClientInProcess: Layer.Layer<Id, never, R>;
}

export const besideThePage = <Id, Client extends object, R, Services>(
	api: Served<Id, Client, R>,
	services: Context.Context<Services>
) =>
	Layer.effect(
		api.Client,
		Effect.map(
			api.Client,
			(client) =>
				Object.fromEntries(
					Object.entries(client).map(([name, call]) => [name, beside(call)])
				) as Client
		)
	).pipe(Layer.provide(api.layerClientInProcess), Layer.provide(Layer.succeedContext(services)));
