import type { Unit } from '#repo/core/internal';

interface Measure {
	readonly unit: Unit;
	readonly seconds: number;
	readonly short: string;
	readonly names: RegExp;
}

const MEASURES: readonly Measure[] = [
	{ unit: 'days', seconds: 86_400, short: 'd', names: /^(d|days?)$/ },
	{ unit: 'hours', seconds: 3600, short: 'h', names: /^(h|hrs?|hours?)$/ },
	{ unit: 'minutes', seconds: 60, short: 'min', names: /^(m|mins?|minutes?)$/ },
	{ unit: 'seconds', seconds: 1, short: 's', names: /^(s|secs?|seconds?)$/ }
];

const measureOf = (unit: Unit) => MEASURES.find((each) => each.unit === unit) as Measure;

export const lengthText = (value: number, unit: Unit) => {
	const own = measureOf(unit);
	let left = Math.round(Math.abs(value) * own.seconds);
	const parts = MEASURES.flatMap(({ seconds, short }) => {
		const count = Math.floor(left / seconds);
		left -= count * seconds;
		return count === 0 ? [] : [`${count} ${short}`];
	});
	return `${value < 0 ? '-' : ''}${parts.join(' ') || `0 ${own.short}`}`;
};

const AS_CLOCK = /^(\d+):([0-5]\d)$/;
const PART = /(\d+(?:\.\d+)?)\s*([a-z]*)\s*/;
const AS_PARTS = new RegExp(`^(?:${PART.source})+$`);
const EACH_PART = new RegExp(PART, 'g');

const secondsIn = (text: string, unit: Unit): number | undefined => {
	const [, hours, minutes] = AS_CLOCK.exec(text) ?? [];
	if (hours && minutes) return secondsIn(`${hours}h${minutes}m`, unit);
	if (!AS_PARTS.test(text)) return undefined;
	const known: Measure[] = [];
	let total = 0;
	for (const [, count, name = ''] of text.matchAll(EACH_PART)) {
		const last = known.at(-1);
		const bare = last ? MEASURES[MEASURES.indexOf(last) + 1] : measureOf(unit);
		const measure = name === '' ? bare : MEASURES.find(({ names }) => names.test(name));
		if (!measure || known.includes(measure)) return undefined;
		known.push(measure);
		total += Number(count) * measure.seconds;
	}
	return total;
};

const CLOSE = 1e-6;

export const lengthIn = (text: string, unit: Unit) => {
	const [, minus, size = ''] = /^([-−]?)\s*(.*)$/.exec(text.trim().toLowerCase()) ?? [];
	const exact = (secondsIn(size, unit) ?? Number.NaN) / measureOf(unit).seconds;
	const value = Math.round(exact);
	if (!Number.isSafeInteger(value) || Math.abs(exact - value) > CLOSE) return undefined;
	return minus && value !== 0 ? -value : value;
};
