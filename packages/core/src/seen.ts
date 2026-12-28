export const readSeen = <A>(
	record: object,
	isHidden: (field: string) => boolean,
	read: (seen: never) => A
): A | undefined => {
	let lacks = false;
	const seen = new Proxy(record, {
		get: (from, field) => {
			if (typeof field !== 'string' || !isHidden(field)) return Reflect.get(from, field);
			lacks = true;
			return undefined;
		}
	});
	try {
		const answer = read(seen as never);
		return lacks ? undefined : answer;
	} catch (failure) {
		if (!lacks) throw failure;
		return undefined;
	}
};
