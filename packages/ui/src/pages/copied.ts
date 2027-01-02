import * as Schema from 'effect/Schema';
import { storedOf, useIn } from '#repo/core/internal';
import { accessIn, draftsOf, openIn, ownerOf, staysOut, valueIn, type Entry } from './entries.ts';
import { labelsOf, type AnyRow, type Kit } from './kit.ts';

const isOfType = ({ field: { schema } }: Entry, value: unknown) =>
	Schema.is(Schema.toType(storedOf(schema)))(value);

export const copiedFrom = (kit: Kit, entries: readonly Entry[], from: AnyRow, person: string) => {
	const { record } = from;
	const mayHide = kit.mayHide(person);
	const { unique = [] } = useIn(kit.resource.schema);
	const alone = unique.flatMap(({ fields }) => (fields.length === 1 ? fields : []));
	const taken = entries.filter(
		(entry) =>
			entry.asked &&
			!staysOut(entry.field) &&
			!alone.includes(ownerOf(entry)) &&
			!(entry.field.relation && mayHide(ownerOf(entry))) &&
			isOfType(entry, valueIn(record, entry.field))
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
	const { now, out = [] } = accessIn(kit, entries, drafts, person, null, null);
	const labels = labelsOf(from);
	return Object.fromEntries(
		openIn(taken, now).flatMap((entry) => {
			const { id } = entry.field;
			return out.includes(ownerOf(entry)) || drafts[id] === blank[id]
				? []
				: [[id, { id: drafts[id] ?? '', label: labels[id] ?? '' }]];
		})
	);
};
