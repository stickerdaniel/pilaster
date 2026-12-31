import { DIGITS, placeAt, tailOf, TIME } from './places.ts';

export const LONGEST_PLACE = 256;

const timeIn = (place: string) => Number.parseInt(place.slice(0, TIME), DIGITS.length);

const middleOf = (previous: string, next: string) => {
	let key = '';
	let top: string | null = next;
	for (let at = 0; ; at += 1) {
		const low = DIGITS.indexOf(previous[at] ?? '0');
		const high = top === null ? DIGITS.length : DIGITS.indexOf(top[at] ?? '0');
		const middle = Math.floor((low + high) / 2);
		if (middle > low) return key + DIGITS[middle];
		key += DIGITS[low];
		if (high > low) top = null;
	}
};

export const placeBetween = (
	previous: string | null,
	next: string | null,
	{ id, now }: { readonly id: string; readonly now: number }
) => {
	if (previous !== null && next !== null && previous >= next)
		throw new RangeError(`No place lies between ${previous} and ${next}`);
	if (next === null)
		return placeAt(previous === null ? now : Math.max(now, timeIn(previous) + 1), id);
	if (previous === null && timeIn(next) > 0) return placeAt(timeIn(next) - 1, id);
	return `${middleOf(previous ?? '', next)}${tailOf(id)}`;
};
