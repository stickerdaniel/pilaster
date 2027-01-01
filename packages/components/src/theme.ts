import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Command } from 'effect/ui';

export const Theme = Schema.Literals(['light', 'dark', 'system']);
export type Theme = typeof Theme.Type;

export const isTheme = Schema.is(Theme);

const THEME = 'theme';

export class Themes extends Context.Service<
	Themes,
	{
		readonly chosen: SubscriptionRef.SubscriptionRef<Theme>;
		readonly choose: (theme: Theme) => Effect.Effect<void>;
		readonly followStore: Effect.Effect<void>;
	}
>()('components/Themes') {
	static readonly layer = Layer.effect(
		Themes,
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const kept = Effect.map(
				Effect.orElseSucceed(store.get(THEME), () => undefined),
				(kept): Theme => (isTheme(kept) ? kept : 'system')
			);
			const chosen = yield* SubscriptionRef.make(yield* kept);
			return {
				chosen,
				choose: (theme) =>
					Effect.andThen(
						SubscriptionRef.set(chosen, theme),
						Effect.ignore(theme === 'system' ? store.remove(THEME) : store.set(THEME, theme))
					),
				followStore: Effect.flatMap(kept, (theme) => SubscriptionRef.set(chosen, theme))
			};
		})
	);
}

export class ChooseTheme extends Command.Service<ChooseTheme>()('components/ChooseTheme', {
	args: { theme: Theme }
}) {}

export const themesLive = ChooseTheme.toLayer(
	Effect.map(
		Themes,
		({ choose }) =>
			({ theme }) =>
				choose(theme)
	)
).pipe(Layer.provideMerge(Themes.layer));

export const followTheme = Effect.gen(function* () {
	const { chosen, followStore } = yield* Themes;
	const system = matchMedia('(prefers-color-scheme: dark)');
	const { classList, style } = document.documentElement;
	const wear = Effect.map(SubscriptionRef.get(chosen), (theme) => {
		const isDark = theme === 'system' ? system.matches : theme === 'dark';
		classList.toggle('dark', isDark);
		style.colorScheme = isDark ? 'dark' : 'light';
	});
	yield* Stream.fromEventListener(window, 'storage').pipe(
		Stream.runForEach(() => followStore),
		Effect.forkScoped({ startImmediately: true })
	);
	yield* Stream.merge(
		SubscriptionRef.changes(chosen),
		Stream.fromEventListener(system, 'change')
	).pipe(
		Stream.runForEach(() => wear),
		Effect.forkScoped({ startImmediately: true })
	);
	yield* wear;
});
