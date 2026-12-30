import { Component } from 'effect/ui';

const choosing = () => import('./choosing.ts');

export const WholeSelect = Component.lazy('WholeSelect', () =>
	choosing().then(({ WholeSelect }) => WholeSelect)
);
export const WholeCombobox = Component.lazy('WholeCombobox', () =>
	choosing().then(({ WholeCombobox }) => WholeCombobox)
);
export const WholeMultiCombobox = Component.lazy('WholeMultiCombobox', () =>
	choosing().then(({ WholeMultiCombobox }) => WholeMultiCombobox)
);

let isHere = false;

export const hasChoosing = () => isHere;

const loaded = async () => {
	const { Arrival } = await choosing();
	await Promise.all(
		[WholeSelect, WholeCombobox, WholeMultiCombobox].map((whole) => whole.preload())
	);
	isHere = true;
	return Arrival;
};

export const LateArrival = Component.lazy('Arrival', loaded);

export const loadChoosing = () => LateArrival.preload();
