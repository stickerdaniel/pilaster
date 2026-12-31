export const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export const TIME = 9;

const inDigits = (value: number, length: number) =>
	value.toString(DIGITS.length).padStart(length, '0');

export const tailOf = (id: string) => {
	let hash = 0x811c9dc5;
	for (const each of id) hash = Math.imul(hash ^ (each.codePointAt(0) ?? 0), 0x01000193);
	return `0${inDigits(hash >>> 0, 7)}1`;
};

export const placeAt = (at: number, id: string) => `${inDigits(at, TIME)}${tailOf(id)}`;
