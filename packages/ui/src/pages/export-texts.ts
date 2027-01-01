import * as Schema from 'effect/Schema';
import { MOST_EXPORTED, type Exporting as Shape, type ExportStep as Step } from './exporting.ts';
import type { Kit } from './kit.ts';

export type Exporting = Shape;
export const Exporting = Schema.Json as unknown as Schema.Codec<Exporting, unknown>;

export type ExportStep = Step;
export const ExportStep = Schema.Json as unknown as Schema.Codec<ExportStep, unknown>;

export type ExportKit = Pick<Kit, 'noun' | 'filterTitle' | 'trends'>;

const number = (count: number) => count.toLocaleString('en');

const nounIn = (kit: ExportKit | undefined) => kit?.noun.other ?? 'records';

export const shareOf = ({ done, total }: Exporting) =>
	total === null ? undefined : Math.min(100, Math.floor((done / Math.max(total, 1)) * 100));

export const titleOfExport = ({ stands }: Exporting, kit: ExportKit | undefined) => {
	const records = nounIn(kit);
	if (stands._tag === 'Working') return `Exporting ${records}`;
	return stands._tag === 'Saved' ? `Exported ${records}` : `Export of ${records}`;
};

export const rowsOf = ({ done, total }: Exporting) =>
	total === null
		? `${number(done)} ${done === 1 ? 'row' : 'rows'}`
		: `${number(done)} of ${number(total)} ${total === 1 ? 'row' : 'rows'}`;

const whyStopped = (
	{ why, field }: Extract<Exporting['stands'], { readonly _tag: 'Stopped' }>,
	kit: ExportKit | undefined
) => {
	const column = kit?.trends.find(({ id }) => id === field);
	switch (why) {
		case 'right':
			return `you may no longer export ${nounIn(kit)}`;
		case 'field':
			return kit && field !== undefined
				? `"${column?.title ?? kit.filterTitle(field)}" is closed to you`
				: 'a column is closed to you';
		case 'lens':
			return 'its list is no longer there for you';
		case 'filling':
			return 'its list is not complete yet after an update';
		case 'most':
			return `it has more than ${number(MOST_EXPORTED)} rows`;
		case 'unanswered':
			return 'the server gives no answer';
		case 'unmade':
			return 'the browser could not make the file';
	}
};

export const newsOfExport = (exporting: Exporting, kit: ExportKit | undefined) =>
	`${titleOfExport(exporting, kit)}: ${
		exporting.stands._tag === 'Working' ? 'started.' : answerOfExport(exporting, kit)
	}`;

export const answerOfExport = (exporting: Exporting, kit: ExportKit | undefined) => {
	const { stands, done } = exporting;
	switch (stands._tag) {
		case 'Working':
			return rowsOf(exporting);
		case 'Saved':
			return `The file with ${number(done)} ${done === 1 ? 'row' : 'rows'} is saved.`;
		case 'Canceled':
			return 'You canceled it. No file was saved.';
		case 'Stopped':
			return `Stopped, because ${whyStopped(stands, kit)}. No file was saved.`;
	}
};
