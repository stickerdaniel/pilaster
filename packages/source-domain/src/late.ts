import * as Effect from 'effect/Effect';

export const late = <Module, Made>(
	load: () => Promise<Module>,
	make: (module: Module) => Made
): Effect.Effect<Made> => {
	let made: Effect.Effect<Made> | undefined;
	return Effect.suspend(
		() =>
			made ??
			Effect.map(Effect.promise(load), (module) => {
				const value = make(module);
				made = Effect.succeed(value);
				return value;
			})
	);
};
