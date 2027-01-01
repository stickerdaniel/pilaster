import type * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import type { AnyResource, ExportPage, Noun, Right, RightPair } from '#repo/core/internal';
import { partOf } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import type { Listed } from './origin.ts';
import { filteredBy, guards, sortedBy } from './reads.ts';
import { FieldUnseen, LensMissing, ListFilling } from './refusals.ts';
import { StrictQuery } from './strict.ts';

export const exportQueryOf = <
	const N extends string,
	Session extends Right,
	Rights extends RightPair,
	E extends Right
>(
	name: N,
	session: Session,
	rights: Rights,
	right: E,
	{
		listed,
		noun,
		waits
	}: {
		readonly listed: Listed;
		readonly noun: Noun;
		readonly waits: () => readonly Domain.Projection.Any[];
	}
) => {
	const { schema } = listed.origin.sighted;
	const [listRight, recordRight]: readonly [Rights['list'], Rights['record']] = [
		rights.list,
		rights.record
	];
	return StrictQuery(
		`${name}Export` as `${N}Export`,
		{
			middleware: guards(session, listRight, recordRight, right),
			input: {
				...filteredBy<AnyResource>(listed),
				...sortedBy<AnyResource>(listed),
				fields: Schema.Array(
					Schema.Literals(Object.keys(schema.fields))
				) as unknown as Schema.Codec<readonly string[]>,
				after: Schema.NullOr(Schema.String)
			},
			success: Schema.Struct({
				rows: Schema.Array(
					Schema.Struct({
						record: partOf(schema),
						labels: Schema.Record(Schema.String, Schema.String),
						place: Schema.Json
					})
				),
				next: Schema.NullOr(Schema.String)
			}) as unknown as Schema.Codec<ExportPage, unknown>,
			rejects: [FieldUnseen, LensMissing, ListFilling] as const,
			get waitsFor() {
				return waits();
			}
		},
		{
			description: FOR_TOOLS
				? `The ${noun.other} of a list for a file, by id. Pass next as after.`
				: ''
		}
	);
};

export interface ExportQuery<
	N extends string,
	Session extends Right,
	Rights extends RightPair,
	E extends Right
> extends ReturnType<typeof exportQueryOf<N, Session, Rights, E>> {
	readonly queryName: `${N}Export`;
}
