interface Receipt {
	readonly stream: string;
	readonly version: number;
}

export const receiptsOf = (answers: ReadonlyArray<{ readonly commits: readonly Receipt[] }>) =>
	answers.flatMap(({ commits }) => commits);
