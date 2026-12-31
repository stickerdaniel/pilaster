import * as DateTime from 'effect/DateTime';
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
	recordOf
}: Pick<Origin, 'aggregate' | 'archives' | 'begins' | 'recordOf'>) => {
	const needsPast = (event: AnyEvent) =>
		archives && recordOf(event)['archived'] === true && event._tag !== `${aggregateName}Archived`;

	const isFirst = ({ event, envelope }: Entry) => event._tag === begins || envelope.seq === 1;

	const stamped = (before: AnyRecord | undefined, entry: Entry): AnyRecord => {
		const { event, envelope } = entry;
		const record = recordOf(event);
		if (begins === undefined) return record;
		const changedAt = DateTime.toEpochMillis(envelope.at);
		const createdAt = isFirst(entry) ? changedAt : before?.['createdAt'];
		const isArchived = archives && record['archived'] === true;
		return {
			...record,
			...(createdAt !== undefined && { createdAt }),
			changedAt,
			...(isArchived && {
				archivedAt: before?.['archivedAt'] ?? changedAt,
				archivedBy: before?.['archivedBy'] ?? event.by.name
			})
		};
	};

	const newestIn = (newestFirst: readonly Entry[]) =>
		newestFirst.reduceRight<AnyRecord | undefined>(stamped, undefined);

	return { isFirst, needsPast, stamped, newestIn };
};
