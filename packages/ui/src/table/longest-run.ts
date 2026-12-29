export const longestRun = (places: readonly number[]): readonly number[] => {
	const ends: number[] = [];
	const before = places.map((place, index) => {
		let [low, high] = [0, ends.length];
		while (low < high) {
			const middle = (low + high) >> 1;
			if ((places[ends[middle] ?? 0] ?? 0) < place) low = middle + 1;
			else high = middle;
		}
		ends[low] = index;
		return ends[low - 1];
	});
	const run: number[] = [];
	for (let at = ends.at(-1); at !== undefined; at = before[at]) run.push(at);
	return run.toReversed();
};
