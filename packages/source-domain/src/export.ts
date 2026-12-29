import type * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import type { AnyResource, ExportPage, Listing, Noun, Right, RightPair } from '#repo/core/internal';
import { partOf } from './flat.ts';
import type { Listed } from './origin.ts';
import { filteredBy, guards } from './reads.ts';
import { FieldUnseen, LensMissing } from './refusals.ts';
import { StrictQuery } from './strict.ts';

export const EXPORTED_AT_ONCE = 1000;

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
	const { origin, shape } = listed;
	const { schema } = origin.sighted;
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
				sort: Schema.Struct({
					by: Schema.Literals(shape.sorts),
					descending: Schema.Boolean
				}) as unknown as Schema.Codec<Listing<AnyResource>['sort']>,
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
						place: Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean]))
					})
				),
				next: Schema.NullOr(Schema.String)
			}) as unknown as Schema.Codec<ExportPage, unknown>,
			rejects: [FieldUnseen, LensMissing] as const,
			get waitsFor() {
				return waits();
			}
		},
		{
			description: `The ${noun.other} that match the search and the filters, ${EXPORTED_AT_ONCE.toLocaleString('en')} at a time in the order of their ids. fields names what to read. Send null as after for the first ones, and next of an answer for those behind it. place is the value that the list sorts by.`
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
