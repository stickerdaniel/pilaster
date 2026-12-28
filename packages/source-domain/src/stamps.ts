import * as DateTime from 'effect/DateTime';
import type { AnyEvent, Origin } from './origin.ts';
import type { AnyRecord } from './sight.ts';

export interface Entry {
	readonly event: AnyEvent;
	readonly envelope: { readonly at: DateTime.Utc };
}

export const stampsOf = ({
	aggregate: { aggregateName },
	archives,
	recordOf
}: Pick<Origin, 'aggregate' | 'archives' | 'recordOf'>) => {
	const needsPast = (event: AnyEvent) =>
		archives && recordOf(event)['archived'] === true && event._tag !== `${aggregateName}Archived`;

	const stamped = (before: AnyRecord | undefined, { event, envelope }: Entry): AnyRecord => {
		const record = recordOf(event);
		if (!archives || record['archived'] !== true) return record;
		const { archivedAt, archivedBy } = (needsPast(event) ? before : undefined) ?? { id: '' };
		return {
			...record,
			archivedAt: archivedAt ?? DateTime.toEpochMillis(envelope.at),
			archivedBy: archivedBy ?? event.by.name
		};
	};

	const newestIn = (newestFirst: readonly Entry[]) =>
		newestFirst.reduceRight<AnyRecord | undefined>(stamped, undefined);

	return { needsPast, stamped, newestIn };
};
