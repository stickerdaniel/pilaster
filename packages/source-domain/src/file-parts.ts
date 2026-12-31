import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import {
	refuse,
	withArticle,
	type HoldsFile,
	type Noun,
	type PictureField,
	type Right
} from '#repo/core/internal';
import { FILE_PASTS, type Attaching } from './attaching.ts';
import { DELETION_PASTS } from './deletion.ts';
import { FOR_TOOLS } from './for-tools.ts';
import type { AnyEvent, Origin } from './origin.ts';
import { FileRefused } from './refusals.ts';
import { StrictQuery } from './strict.ts';

interface Heard {
	readonly event: AnyEvent & { readonly id: string };
	readonly envelope: { readonly seq: number };
}

const Sending = {
	address: Schema.String,
	headers: Schema.Record(Schema.String, Schema.String)
};
const MOST_PICTURES = 100;

export const filePartsOf = <
	const N extends string,
	Session extends Right,
	W extends Right,
	R extends Right,
	L extends Right
>(
	name: N,
	{
		session,
		writes,
		reads,
		noun: { one },
		origin: { aggregate, recordOf },
		attaching: { FilesReleased },
		log,
		listed,
		rows
	}: {
		readonly session: Session;
		readonly writes: W;
		readonly reads: R;
		readonly noun: Noun;
		readonly origin: Origin;
		readonly attaching: Attaching;
		readonly log: Domain.View.Any;
		readonly listed: L;
		readonly rows: Domain.Projection.Any;
	}
) => {
	const input = { id: Schema.String, key: Schema.String };
	const guards = <Other extends Right>(other: Other) =>
		[...new Set<Right>([session, other])] as unknown as readonly [Session, Other];
	const deletions: readonly string[] = DELETION_PASTS.map((past) => `${name}${past}`);
	const Policy = Domain.Policy(
		`${name}Files` as `${N}Files`,
		{
			from: aggregate,
			key: Schema.String,
			keyOf: {
				[name]: ({ event, envelope }: Heard) =>
					event._tag === FilesReleased.tag ? `${event.id}/${envelope.seq}` : recordOf(event).id
			},
			on: aggregate.definition.events.filter(({ tag }) => !deletions.includes(tag))
		} as never
	);
	const Upload = StrictQuery(
		`${name}Upload` as `${N}Upload`,
		{
			middleware: guards(writes),
			input,
			success: Schema.Struct({ ...Sending, small: Schema.optionalKey(Schema.Struct(Sending)) }),
			rejects: [FileRefused] as const
		},
		{
			description: FOR_TOOLS
				? `The address for a file that Request${name}File announced, and the headers to send. Send the file there with PUT within 5 minutes. Only the person who announced the file gets it, for 2 minutes.`
				: ''
		}
	);
	const Open = StrictQuery(
		`${name}File` as `${N}File`,
		{
			middleware: guards(reads),
			input: { ...input, saves: Schema.optionalKey(Schema.Boolean) },
			success: Schema.NullOr(
				Schema.Struct({
					address: Schema.String,
					name: Schema.String,
					type: Schema.String,
					size: Schema.Int
				})
			),
			waitsFor: [log] as const
		},
		{
			description: FOR_TOOLS
				? `The address that opens a file of ${withArticle(one)}, by the key in its field. It will end after 15 to 30 minutes, and whoever has it can open the file. null when the ${one} names no such file. With saves: true a picture is a download.`
				: ''
		}
	);
	const Pictures = StrictQuery(
		`${name}Pictures` as `${N}Pictures`,
		{
			middleware: guards(listed),
			input: {
				pictures: Schema.Array(Schema.Struct(input)).check(Schema.isMaxLength(MOST_PICTURES))
			},
			success: Schema.Array(Schema.Struct({ key: Schema.String, address: Schema.String })),
			waitsFor: [rows, log] as const
		},
		{
			description: FOR_TOOLS
				? `The addresses of up to ${MOST_PICTURES} small JPEGs, by the id of the ${one} and the key in its field, for 15 to 30 minutes. A picture that the person may not see is left out.`
				: ''
		}
	);
	return { Policy, Upload, Open, Pictures };
};
export type FilePartsOf<
	N extends string,
	Session extends Right,
	W extends Right,
	R extends Right,
	L extends Right
> = ReturnType<typeof filePartsOf<N, Session, W, R, L>>;
export type FileParts = FilePartsOf<string, Right, Right, Right, Right>;

export type Pictured<O> = O extends { readonly schema: { readonly fields: infer Fields } }
	? HoldsFile<
			{
				readonly fields: {
					readonly [F in keyof Fields as string extends F ? never : F]: Fields[F];
				};
			},
			PictureField
		>
	: false;

export const checkFileParts = ({ apiName, model }: Domain.Api.Any) => {
	const { aggregates, policies = [] } = model.definitions;
	const held = policies.map(({ policyName }) => policyName);
	for (const aggregate of aggregates) {
		if (!FILE_PASTS.every((past) => past in aggregate)) continue;
		const name = `${aggregate.aggregateName}Files`;
		if (!held.includes(name))
			refuse(
				`The model of ${apiName} lacks ${name}, so a file that no ${aggregate.aggregateName} names would stay in the storage. Keep what Records.all returned beside your own: policies: [...resources.policies, Own]`
			);
	}
};
