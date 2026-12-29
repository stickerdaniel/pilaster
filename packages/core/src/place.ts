export type PlaceValue = string | number | boolean | null;

export interface SortPlace {
	readonly value: PlaceValue;
	readonly id: string;
}

export const orderOf = (descending: boolean) => (a: SortPlace, b: SortPlace) => {
	if (a.value === null || b.value === null) {
		if (a.value !== b.value) return a.value === null ? 1 : -1;
	} else if (a.value !== b.value) return a.value < b.value === descending ? 1 : -1;
	return a.id === b.id ? 0 : a.id < b.id === descending ? 1 : -1;
};
