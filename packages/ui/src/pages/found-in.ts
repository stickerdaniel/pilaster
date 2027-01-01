import { folded, soughtIn } from '#repo/core/internal';

const first = (most: number, holds: (at: number) => boolean) => {
	let [from, to] = [0, most];
	while (from < to) {
		const middle = Math.floor((from + to) / 2);
		if (holds(middle)) to = middle;
		else from = middle + 1;
	}
	return from;
};

export const foundIn = (text: string, typed: string) => {
	const sought = folded(typed);
	const holds = (from: number, to?: number) => folded(text.slice(from, to)).includes(sought);
	if (sought === '' || !holds(0)) return undefined;
	const end = first(text.length, (at) => holds(0, at));
	const start = end - first(end, (length) => holds(end - length, end));
	const [marks = ''] = /^\p{M}*/u.exec(text.slice(end)) ?? [];
	const to = end + marks.length;
	return [text.slice(0, start), text.slice(start, to), text.slice(to)] as const;
};

export const partsIn = (text: string, typed: string) => {
	const whole = foundIn(text, typed);
	const found = whole ? [whole] : soughtIn(typed).flatMap((word) => [foundIn(text, word) ?? []]);
	const isMarked = (at: number) =>
		found.some(
			([before = '', part = '']) => at >= before.length && at < before.length + part.length
		);
	const edges = found.flatMap(([before = '', part = '']) => [
		before.length,
		before.length + part.length
	]);
	const places = [...new Set([0, ...edges, text.length])].sort((a, b) => a - b);
	return places.slice(1).map((end, index) => {
		const start = places[index] ?? 0;
		return { text: text.slice(start, end), isFound: isMarked(start) };
	});
};
