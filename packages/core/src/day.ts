export const dayAt = (at: number) => new Date(at).toISOString().slice(0, 10);

export const midnight = (day: string) => {
	const at = Date.parse(`${day}T00:00:00Z`);
	return !Number.isNaN(at) && dayAt(at) === day ? at : Number.NaN;
};
