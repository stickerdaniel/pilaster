const told = new WeakMap<object, readonly string[]>();

export const tell = <Event extends object>(event: Event, fields: readonly string[]): Event => {
	told.set(event, fields);
	return event;
};

export const toldBy = (event: unknown): readonly string[] =>
	(typeof event === 'object' && event !== null && told.get(event)) || [];
