import type * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';

type Handling<Given> = Effect.Effect<
	(...asked: never) => Effect.Effect<unknown, unknown, Given>,
	never,
	unknown
>;

export const implement = <Given = never>(declared: unknown, handling: Handling<NoInfer<Given>>) =>
	(declared as { readonly toLayer: (handling: Handling<Given>) => Layer.Layer<never> }).toLayer(
		handling
	);
