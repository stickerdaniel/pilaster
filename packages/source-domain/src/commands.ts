import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import {
	fileFieldsOf,
	holdsReferences,
	withArticle,
	wordsOf,
	type HoldsFile,
	type ListedIn,
	type RecordSchema,
	type ReferenceOf,
	type Right
} from '#repo/core/internal';
import { Actor, changesOf, inputsOf, type Recorded } from './flat.ts';
import {
	changedMeanwhileOf,
	FieldClosed,
	FileRefused,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused,
	type ChangedMeanwhile
} from './refusals.ts';
import { Standings } from './standing.ts';
import { onlyThese, StrictCommand } from './strict.ts';

type Refusing<S extends RecordSchema> =
	HoldsFile<S> extends true ? readonly [typeof FileRefused] : readonly [];

type Listing<S extends RecordSchema> = [ListedIn<S, ReferenceOf<S>>] extends [never]
	? readonly []
	: readonly [typeof Standings];

export const holdsLists = ({ fields }: RecordSchema) => Object.values(fields).some(holdsReferences);

const generated = <
	const N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right
>(
	name: N,
	schema: S,
	record: Recorded<S>,
	{ session, writes }: { readonly session: Session; readonly writes: W }
) => {
	const middleware = [...new Set<Right>([session, writes])] as unknown as readonly [Session, W];
	const snapshot = { record, by: Actor };
	const reply = {
		record: Schema.NullOr(Schema.Struct({ id: Schema.String, revision: Schema.Int }))
	};
	const ChangedMeanwhile: ChangedMeanwhile<S> = changedMeanwhileOf(record);
	const Created = Domain.Event(`${name}Created` as `${N}Created`, snapshot);
	const Updated = Domain.Event(`${name}Updated` as `${N}Updated`, snapshot);
	const Archived = Domain.Event(`${name}Archived` as `${N}Archived`, snapshot);
	const Restored = Domain.Event(`${name}Restored` as `${N}Restored`, snapshot);

	const one = withArticle(wordsOf(name).toLowerCase());
	const refusesFiles = (fileFieldsOf(schema.fields).length > 0
		? [FileRefused]
		: []) as unknown as Refusing<S>;
	const Create = StrictCommand(
		`Create${name}` as `Create${N}`,
		{
			middleware,
			input: { id: Schema.String, ...inputsOf(schema) },
			events: [Created],
			rejects: [
				RecordIdRefused,
				RecordExists,
				FieldClosed,
				RecordOutOfSight,
				ReferenceRefused,
				RecordUnfit,
				...refusesFiles
			],
			reply
		},
		{ description: `Create ${one}. Give it an id that is not in use, such as a new UUID.` }
	);
	const listing = holdsLists(schema) ? [...middleware, Standings] : middleware;
	const Update = StrictCommand(
		`Update${name}` as `Update${N}`,
		{
			middleware: listing as unknown as readonly [Session, W, ...Listing<S>],
			input: {
				id: Schema.String,
				revision: Schema.Int,
				changes: onlyThese(changesOf(schema))
			},
			events: [Updated],
			rejects: [
				RecordMissing,
				RecordArchived,
				ChangedMeanwhile,
				FieldClosed,
				RecordOutOfSight,
				ReferenceRefused,
				RecordUnfit,
				...refusesFiles
			],
			reply
		},
		{
			description: `Change ${one}. Send only the fields that change, and the revision that you read last.`
		}
	);
	const Archive = StrictCommand(
		`Archive${name}` as `Archive${N}`,
		{
			middleware,
			input: { id: Schema.String },
			events: [Archived],
			rejects: [RecordMissing, RecordArchived]
		},
		{
			description: `Archive ${one}. It will leave the list, and nobody can change it while it is archived.`
		}
	);
	const Restore = StrictCommand(
		`Restore${name}` as `Restore${N}`,
		{
			middleware: [...middleware, Standings] as const,
			input: { id: Schema.String },
			events: [Restored],
			rejects: [RecordMissing, RecordNotArchived, ReferenceRefused, RecordUnfit]
		},
		{ description: `Bring back ${one} from the archive, with each value that it had.` }
	);
	return {
		ChangedMeanwhile,
		Created,
		Updated,
		Archived,
		Restored,
		Create,
		Update,
		Archive,
		Restore
	};
};

export interface Writing<
	N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right
> {
	readonly name: N;
	readonly schema: S;
	readonly session: Session;
	readonly writes: W;
}
type AnyWriting = Writing<string, RecordSchema, Right, Right>;
type Generated<A extends AnyWriting> = ReturnType<
	typeof generated<A['name'], A['schema'], A['session'], A['writes']>
>;
type Part<A extends AnyWriting, P extends keyof Generated<A>> = Generated<A>[P];

export interface CreateCommand<A extends AnyWriting> extends Part<A, 'Create'> {
	readonly tag: `Create${A['name']}`;
}
export interface UpdateCommand<A extends AnyWriting> extends Part<A, 'Update'> {
	readonly tag: `Update${A['name']}`;
}
export interface ArchiveCommand<A extends AnyWriting> extends Part<A, 'Archive'> {
	readonly tag: `Archive${A['name']}`;
}
export interface RestoreCommand<A extends AnyWriting> extends Part<A, 'Restore'> {
	readonly tag: `Restore${A['name']}`;
}

type Commands<A extends AnyWriting> = Omit<
	Generated<A>,
	'Create' | 'Update' | 'Archive' | 'Restore'
> & {
	readonly Create: CreateCommand<A>;
	readonly Update: UpdateCommand<A>;
	readonly Archive: ArchiveCommand<A>;
	readonly Restore: RestoreCommand<A>;
};

export const commandsOf = <
	const N extends string,
	S extends RecordSchema,
	Session extends Right,
	W extends Right
>(
	...given: Parameters<typeof generated<N, S, Session, W>>
) => generated(...given) as unknown as Commands<Writing<N, S, Session, W>>;
