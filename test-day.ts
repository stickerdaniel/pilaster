export const TODAY = Date.UTC(2026, 11, 28, 12, 40);

const realDate = Date;

export const moveDate = (ahead: number, real = Date) => {
	const now = () => real.now() + ahead;
	globalThis.Date = new Proxy(real, {
		construct: (target, given, made) =>
			Reflect.construct(target, given.length > 0 ? given : [now()], made),
		get: (target, key) => (key === 'now' ? now : Reflect.get(target, key))
	});
};

export const beginToday = () => {
	const ahead = TODAY - realDate.now();
	moveDate(ahead, realDate);
	return ahead;
};

export const returnToRealDay = () => {
	globalThis.Date = realDate;
};
