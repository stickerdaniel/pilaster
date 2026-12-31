import * as DateTime from 'effect/DateTime';
import { LIST_PLACE } from '#repo/core/internal';
import { placeAfter, type Ordering } from './ordering.ts';
import type { AnyEvent, Origin } from './origin.ts';
import type { AnyRecord } from './sight.ts';

export interface Entry {
	readonly event: AnyEvent;
	readonly envelope: { readonly at: DateTime.Utc; readonly seq: number };
}

export const stampsOf = ({
	aggregate: { aggregateName },
	archives,
	begins,
	ordering,
	readings,
	recordOf
}: Pick<Origin, 'aggregate' | 'archives' | 'begins' | 'ordering' | 'readings' | 'recordOf'>) => {
	const isReading = (event: AnyEvent) => event._tag === readings?.SecretShown.tag;
	const isMove = (event: AnyEvent) => event._tag === ordering?.Reordered.tag;

	const needsPast = (event: AnyEvent) =>
		isReading(event) ||
		isMove(event) ||
		(archives && recordOf(event)['archived'] === true && event._tag !== `${aggregateName}Archived`);

	const isFirst = ({ event, envelope }: Entry) => event._tag === begins || envelope.seq === 1;

	const placeOf = (
		ordering: Ordering,
		before: AnyRecord | undefined,
		{ event, envelope }: Entry
	) => {
		const place = before?.[LIST_PLACE];
		const held = before && typeof place === 'string' ? { record: before, place } : null;
		return placeAfter(ordering, held, event as never, envelope);
	};

	const stamped = (before: AnyRecord | undefined, entry: Entry): AnyRecord => {
		const { event, envelope } = entry;
		const record = recordOf(event);
		if (begins === undefined) return record;
		const at = DateTime.toEpochMillis(envelope.at);
		const changedAt = isMove(event) ? before?.['changedAt'] : at;
		const createdAt = isFirst(entry) ? at : before?.['createdAt'];
		const isArchived = archives && record['archived'] === true;
		return {
			...record,
			...(createdAt !== undefined && { createdAt }),
			...(changedAt !== undefined && { changedAt }),
			...(ordering && { [LIST_PLACE]: placeOf(ordering, before, entry) }),
			...(isArchived && {
				archivedAt: before?.['archivedAt'] ?? at,
				archivedBy: before?.['archivedBy'] ?? event.by.name
			})
		};
	};

	const newestIn = (newestFirst: readonly Entry[]) =>
		newestFirst
			.filter(({ event }) => !isReading(event))
			.reduceRight<AnyRecord | undefined>(stamped, undefined);

	return { isFirst, isReading, needsPast, stamped, newestIn };
};
