export const lostMistake = (
	its: string,
	lost: ReadonlyArray<readonly [part: string, name: string]>
) =>
	`${its} lacks ${lost.map(([, name]) => name).join(', ')}. Add what Records.all returned to the model: ${lost.map(([part]) => `${part}: [...resources.${part}]`).join(', ')}`;
