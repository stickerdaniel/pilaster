import type { DeskChange } from './panel-source.ts';

export const MOST_PINS = 30;

type Pins = readonly string[];

export const pinsAfter = <P extends Pins | null>(pins: P, change: DeskChange): P | Pins => {
	switch (change._tag) {
		case 'StartPins':
			return pins ?? change.pins;
		case 'Pin': {
			const others = (pins ?? []).filter((entry) => entry !== change.entry);
			const at = change.before === null ? -1 : others.indexOf(change.before);
			return others.toSpliced(at < 0 ? others.length : at, 0, change.entry);
		}
		case 'Unpin':
			return (pins ?? []).filter((entry) => entry !== change.entry);
		default:
			return pins;
	}
};
