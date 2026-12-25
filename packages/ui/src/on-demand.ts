export const once = <A extends object>(build: () => A) => {
	let built: A | undefined;
	return () => (built ??= build());
};

export const onDemand = <Own extends object, Rest extends object>(
	own: Own,
	restFor: (key: PropertyKey) => Rest
) => {
	const holderOf = (key: PropertyKey) => (key in own ? own : restFor(key));
	return new Proxy(own, {
		get: (_, key) => Reflect.get(holderOf(key), key) as unknown,
		has: (_, key) => key in holderOf(key)
	}) as Own & Rest;
};
