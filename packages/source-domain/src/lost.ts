export type Lost = readonly [part: string, name: string];

export const lostMistake = (its: string, lost: readonly Lost[]) =>
	`${its} lacks ${lost.map(([, name]) => name).join(', ')}. Add what Records.all returned to the model: ${[...new Set(lost.map(([part]) => `${part}: [...resources.${part}]`))].join(', ')}`;
