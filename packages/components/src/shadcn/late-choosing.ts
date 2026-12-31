import { Component } from 'effect/ui';
import { Arrival } from './arrival.ts';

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
	await choosing();
	await Promise.all(
		[WholeSelect, WholeCombobox, WholeMultiCombobox].map((whole) => whole.preload())
	);
	isHere = true;
	return Arrival;
};

export const LateChoosing = Component.lazy('LateChoosing', loaded);

export const loadChoosing = () => LateChoosing.preload();
