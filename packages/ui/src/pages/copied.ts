import {
	accepts,
	accessIn,
	draftsOf,
	openIn,
	ownerOf,
	STAY_OUT,
	valueIn,
	type Entry
} from './entries.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit } from './kit.ts';

export const copiedFrom = (kit: Kit, entries: readonly Entry[], from: AnyRow, person: string) => {
	const { record, withheld } = from;
	const isSeen = (entry: Entry) =>
		!kit.isHidden(ownerOf(entry), person, valuesOf(record), withheld);
	const taken = entries.filter(
		(entry) =>
			entry.asked &&
			!STAY_OUT.includes(entry.field.kind) &&
			isSeen(entry) &&
			accepts(entry, valueIn(record, entry.field))
	);
	const drafts = {
		...draftsOf(entries, null),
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
		openIn(taken, now).map(({ field: { id } }) => [
			id,
			{ id: drafts[id] ?? '', label: labels[id] ?? '' }
		])
	);
};
