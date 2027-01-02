import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import {
	isRefused,
	misfitsIn,
	ownerOf,
	spread,
	unfitIn,
	type RecordChecks,
	type Unfit
} from '#repo/core/internal';
import { RecordUnfit } from './refusals.ts';
import { withheldFrom, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export interface Beside {
	readonly asked: AnyRecord;
	readonly problems: readonly Unfit[];
	readonly sendersOf?: (path: string) => readonly string[];
}

export const fitOf =
	(
		sighted: AnySighted,
		checks: RecordChecks,
		mayRead: (person: unknown, stored: AnyRecord | null, record: AnyRecord) => boolean
	) =>
	(
		person: unknown,
		record: AnyRecord,
		stored: AnyRecord | null = null,
		sent: object = {},
		beside: Beside = { asked: record, problems: [] }
	) => {
		const { fields } = sighted.schema;
		const isOldMisfit = (field: string) =>
			stored !== null &&
			Equal.equals(record[field], stored[field]) &&
			isRefused(checks.fields[field], record[field]);
		const named = new Set(beside.problems.flatMap(({ reads }) => reads));
		const found = [
			...misfitsIn(checks.fields, record, stored).filter(
				({ reads }) => !reads.some((field) => named.has(field))
			),
			...unfitIn({ fields, filters: checks.filters }, record, stored, undefined, isOldMisfit)
		];
		const { sendersOf = (path: string) => [path] } = beside;
		if (found.length + beside.problems.length === 0) return Effect.void;
		const isWhole = mayRead(person, stored, record);
		const withheld = [record, ...(stored ? [stored] : [])].flatMap((each) =>
			withheldFrom(sighted, person, each)
		);
		const toldOf = (problems: readonly Unfit[], values: AnyRecord) => {
			const [own, all] = [sent, values].map((each) => ({
				...each,
				...spread(fields, each)
			})) as [Values, Values];
			const isOwn = (field: string) => field in own && Equal.equals(own[field], all[field]);
			const isSeen = (field: string) =>
				(isWhole || isOwn(field)) && !withheld.includes(ownerOf(fields, field));
			return problems.map(({ at, text, reads }) => ({
				fields: [...new Set(at.flatMap(sendersOf))].filter(isSeen),
				text: [...reads, ...at].every(isSeen) ? text : null
			}));
		};
		const told = [...toldOf(beside.problems, beside.asked), ...toldOf(found, record)];
		return new RecordUnfit({
			problems: told.filter(
				(problem, at) =>
					problem.text !== null || told.findIndex((other) => Equal.equals(other, problem)) === at
			)
		});
	};
