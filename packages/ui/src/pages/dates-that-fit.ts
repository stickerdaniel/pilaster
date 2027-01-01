interface Mark {
	readonly at: number;
	readonly text: string;
}

const WIDTH_OF_A_SIGN = 0.57;
const GAP = 0.5;
const STEPS = [4, 3, 2, 1];

const widthOf = (text: string) => text.length * WIDTH_OF_A_SIGN;

const roomFor = (marks: readonly Mark[]) =>
	Math.max(
		...marks.slice(1).map(({ at, text }, index) => {
			const before = marks[index] ?? { at: 0, text: '' };
			const taken = widthOf(before.text) * (1 - before.at) + GAP + widthOf(text) * at;
			return taken / (at - before.at);
		})
	);

export const roomForEach = (marks: readonly Mark[]) => {
	const last = marks.length - 1;
	const steps = STEPS.filter((step) => last % step === 0);
	return marks.map((_, index) => {
		if (index === last) return 0;
		const own = steps.find((step) => index % step === 0) ?? 1;
		return roomFor(marks.filter((_, other) => other % own === 0));
	});
};
