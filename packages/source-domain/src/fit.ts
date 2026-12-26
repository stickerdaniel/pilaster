import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import { pathsOf, spread, unfitIn, type RecordChecks } from '#repo/core/internal';
import { RecordUnfit } from './refusals.ts';
import { withheldFrom, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export const unfitMistake = (tag: string) =>
	`${tag} may store values that the check on the whole record refuses, so it needs the rejection RecordUnfit`;

export const fitOf =
	(
		sighted: AnySighted,
		checks: RecordChecks,
		mayRead: (person: unknown, stored: AnyRecord | null, record: AnyRecord) => boolean
	) =>
	(person: unknown, record: AnyRecord, stored: AnyRecord | null = null, sent: object = {}) => {
		const { fields } = sighted.schema;
		const [own, all] = [sent, record].map((values) => ({
			...values,
			...spread(fields, values)
		})) as [Values, Values];
		const isOwn = (field: string) => field in own && Equal.equals(own[field], all[field]);
		const mayKnow = mayRead(person, stored, record) ? () => true : isOwn;
		const withheld = [record, ...(stored ? [stored] : [])].flatMap((each) =>
			withheldFrom(sighted, person, each).flatMap((field) => [
				field,
				...pathsOf(field, fields[field])
			])
		);
		const isSeen = (field: string) => mayKnow(field) && !withheld.includes(field);
		const problems = unfitIn(checks, record, stored).map(({ at, text, reads }) => ({
			fields: at.filter(isSeen),
			text: [...reads, ...at].every(isSeen) ? text : null
		}));
		return problems.length === 0 ? Effect.void : new RecordUnfit({ problems });
	};
