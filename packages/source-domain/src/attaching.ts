import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import {
	fileFieldsOf,
	filesIn,
	pictureFieldsOf,
	withArticle,
	wordsOf,
	type RecordSchema,
	type Right
} from '#repo/core/internal';
import type { Deletion } from './deletion.ts';
import { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { eventOf } from './generated.ts';
import {
	FieldClosed,
	FileRefused,
	RecordArchived,
	RecordIdRefused,
	RecordMissing
} from './refusals.ts';
import { StrictCommand } from './strict.ts';

export const HeldFile = Schema.Struct({
	key: Schema.String,
	field: Schema.String,
	type: Schema.String,
	size: Schema.Int,
	small: Schema.optionalKey(Schema.Int),
	askedAt: Schema.NullOr(Schema.Int),
	by: Schema.String,
	unnamedSince: Schema.NullOr(Schema.Int)
});
export type HeldFile = typeof HeldFile.Type;

export const FilesAlone = Schema.Struct({
	files: Schema.Array(HeldFile),
	record: Schema.optionalKey(Schema.Never)
});
interface HoldsFiles {
	readonly files: readonly HeldFile[];
}

export const heldFilesIn = (state: unknown): readonly HeldFile[] =>
	typeof state === 'object' && state !== null && 'files' in state
		? (state as HoldsFiles).files
		: [];

class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {
	override get message() {
		return 'Only the server sends this command.';
	}
}

export class ServerOnly extends RpcMiddleware.Service<ServerOnly>()('source-domain/ServerOnly', {
	error: NotAllowed
}) {}

export const ServerOnlyLive = Layer.succeed(ServerOnly, () => new NotAllowed());

export const FILE_PASTS = ['FileRequested', 'FilesReleased'] as const;

export const filesOf = <const N extends string, Session extends Right, W extends Right>(
	name: N,
	{ fields }: RecordSchema,
	middleware: readonly [Session, W],
	deletion: Deletion | undefined
) => {
	const FileRequested = eventOf(`${name}FileRequested` as `${N}FileRequested`, {
		id: Schema.String,
		key: Schema.String,
		field: Schema.String,
		type: Schema.String,
		size: Schema.Int,
		small: Schema.optionalKey(Schema.Int),
		by: Actor
	});
	const FilesReleased = eventOf(`${name}FilesReleased` as `${N}FilesReleased`, {
		id: Schema.String,
		keys: Schema.Array(Schema.String)
	});
	const one = withArticle(wordsOf(name).toLowerCase());
	const small =
		pictureFieldsOf(fields).length > 0
			? ' A picture needs small, the size of a JPEG copy of up to 200 kB.'
			: '';
	const RequestFile = Object.assign(
		StrictCommand(
			`Request${name}File` as `Request${N}File`,
			{
				middleware,
				input: {
					id: Schema.String,
					field: Schema.Literals(fileFieldsOf(fields).map(([field]) => field)),
					type: Schema.String,
					size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
					small: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)))
				},
				events: [FileRequested],
				rejects: [RecordIdRefused, RecordMissing, RecordArchived, FieldClosed, FileRefused],
				reply: { key: Schema.String }
			},
			{
				description: FOR_TOOLS
					? `Announce a file for ${one}, or for a new one with the id that it will get. Name the field, the type and the size in bytes. The answer has the key of the file. Ask ${name}Upload for the address within 2 minutes, send the file there, and save its key, name, type and size in the field within a day.${small}`
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	const Sweep = Object.assign(
		Domain.Command(
			`Sweep${name}` as `Sweep${N}`,
			{
				middleware: [ServerOnly] as const,
				input: { id: Schema.String },
				events: [FilesReleased, ...(deletion ? [deletion.ErasureDue] : [])] as unknown as readonly [
					typeof FilesReleased
				]
			},
			{
				description: FOR_TOOLS
					? `The server sends this to itself, and refuses it from everybody else.`
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	return { RequestFile, FileRequested, FilesReleased, Sweep };
};
export type FilesOf<N extends string, Session extends Right, W extends Right> = ReturnType<
	typeof filesOf<N, Session, W>
>;
export type Attaching = FilesOf<string, Right, Right>;

interface Requested extends Pick<HeldFile, 'key' | 'field' | 'type' | 'size' | 'small'> {
	readonly by: Actor;
}
interface Envelope {
	readonly at: DateTime.DateTime;
}

export const withFiles =
	<Before, Snapshot extends { readonly record: Readonly<Record<string, unknown>> }, After>(
		{ fields }: RecordSchema,
		evolve: (before: Before, event: Snapshot, envelope: Envelope) => After
	) =>
	(before: Before, event: Snapshot, envelope: Envelope): After & HoldsFiles => {
		const now = DateTime.toEpochMillis(envelope.at);
		const named = new Map(
			filesIn(fields, event.record).map(({ field, file: { key, type, size } }) => [
				key,
				{ key, field, type, size, unnamedSince: null }
			])
		);
		const files = heldFilesIn(before);
		const known = new Set(files.map(({ key }) => key));
		return {
			...evolve(before, event, envelope),
			files: [
				...files.map((file) => ({
					...file,
					...(named.get(file.key) ?? { unnamedSince: file.unnamedSince ?? now })
				})),
				...[...named.values()]
					.filter(({ key }) => !known.has(key))
					.map((file) => ({ ...file, askedAt: null, by: '' }))
			]
		};
	};

const filesAfter = (state: object | null, files: readonly HeldFile[]) =>
	state && 'record' in state ? { ...state, files } : files.length > 0 ? { files } : null;

export const evolveFiles = ({ FileRequested, FilesReleased }: Attaching) => ({
	[FileRequested.tag]: (state: object | null, file: Requested, { at }: Envelope) => {
		if (state && 'deletion' in state) return state;
		const { key, field, type, size, small, by } = file;
		const askedAt = DateTime.toEpochMillis(at);
		const asked = {
			key,
			field,
			type,
			size,
			...(small !== undefined && { small }),
			by: by.id,
			askedAt,
			unnamedSince: askedAt
		};
		return filesAfter(state, [...heldFilesIn(state), asked]);
	},
	[FilesReleased.tag]: (state: object | null, { keys }: { readonly keys: readonly string[] }) =>
		state && 'deletion' in state
			? state
			: filesAfter(
					state,
					heldFilesIn(state).filter(({ key }) => !keys.includes(key))
				)
});

export const lastAskedIn = (files: readonly HeldFile[]) =>
	files.reduce<number | null>(
		(last, { askedAt }) => (askedAt !== null && askedAt > (last ?? 0) ? askedAt : last),
		null
	);
