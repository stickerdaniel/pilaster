import { accepts, accessIn, draftsOf, openIn, STAY_OUT, valueIn, type Entry } from './entries.ts';
import { labelsOf, type AnyRow, type Kit } from './kit.ts';

export const copiedFrom = (kit: Kit, entries: readonly Entry[], from: AnyRow, person: string) => {
	const { record } = from;
	const taken = entries.filter(
		(entry) =>
			entry.asked &&
			!STAY_OUT.includes(entry.field.kind) &&
			accepts(entry, valueIn(record, entry.field))
	);
	const blank = draftsOf(entries, null);
	const drafts = {
		...blank,
		...Object.fromEntries(
			taken.map(({ field, lines }) => {
				const draft = field.draft(valueIn(record, field) as never);
				return [field.id, lines?.fresh(draft) ?? draft];
			})
		)
	};
	const { now } = accessIn(kit, entries, drafts, person, null, null);
	const labels = labelsOf(from);
	return Object.fromEntries(
		openIn(taken, now).flatMap(({ field: { id } }) =>
			drafts[id] === blank[id] ? [] : [[id, { id: drafts[id] ?? '', label: labels[id] ?? '' }]]
		)
	);
};
