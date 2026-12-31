import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Schema from 'effect/Schema';
import { withArticle, wordsOf, type Right } from '#repo/core/internal';
import { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { RecordMissing, RecordNotArchived } from './refusals.ts';
import { StrictCommand } from './strict.ts';

export const DeletedState = Schema.Struct({
	deletion: Schema.Literals(['running', 'finished']),
	by: Schema.String,
	lastUploadAt: Schema.optionalKey(Schema.Int)
});
export type DeletedState = typeof DeletedState.Type;

export const deletedIn = (state: unknown): DeletedState | undefined =>
	typeof state === 'object' && state !== null && 'deletion' in state
		? (state as DeletedState)
		: undefined;

export const DELETION_PASTS = ['Deleted', 'ErasureDue', 'Emptied', 'Erased'] as const;

const gone = { id: Schema.String };

export const deletionOf = <const N extends string, Session extends Right, D extends Right>(
	name: N,
	session: Session,
	deletes: D
) => {
	const Deleted = Domain.Event(`${name}Deleted` as `${N}Deleted`, {
		...gone,
		by: Actor,
		lastUploadAt: Schema.optionalKey(Schema.Int)
	});
	const ErasureDue = Domain.Event(`${name}ErasureDue` as `${N}ErasureDue`, gone);
	const Emptied = Domain.Event(`${name}Emptied` as `${N}Emptied`, gone);
	const Erased = Domain.Event(`${name}Erased` as `${N}Erased`, gone);
	const one = withArticle(wordsOf(name).toLowerCase());
	const Delete = StrictCommand(
		`Delete${name}` as `Delete${N}`,
		{
			middleware: [...new Set<Right>([session, deletes])] as unknown as readonly [Session, D],
			input: { id: Schema.String },
			events: [Deleted, ErasureDue],
			rejects: [RecordMissing, RecordNotArchived]
		},
		{
			description: FOR_TOOLS
				? `Delete ${one} for good, with its history. Archive it first. Nobody will be able to bring it back.`
				: ''
		}
	);
	return { deletes, Delete, Deleted, ErasureDue, Emptied, Erased };
};
export type DeletionOf<N extends string, Session extends Right, D extends Right> = ReturnType<
	typeof deletionOf<N, Session, D>
>;
export type Deletion = DeletionOf<string, Right, Right>;

export const evolveDeleted = ({ Deleted, ErasureDue, Emptied, Erased }: Deletion) => {
	const stays = (held: unknown) => held;
	return {
		[Deleted.tag]: (
			_: unknown,
			{ by, lastUploadAt }: { readonly by: Actor; readonly lastUploadAt?: number }
		): DeletedState => ({
			deletion: 'running',
			by: by.id,
			...(lastUploadAt !== undefined && { lastUploadAt })
		}),
		[ErasureDue.tag]: stays,
		[Emptied.tag]: stays,
		[Erased.tag]: (held: unknown) => ({ ...deletedIn(held), deletion: 'finished' })
	};
};

interface Recorded {
	readonly event: { readonly _tag: string };
	readonly envelope: { readonly at: DateTime.Utc };
}

export const deletionIn = (entries: readonly Recorded[], { Deleted, Erased }: Deletion) => {
	const found = entries.find(({ event }) => event._tag === Deleted.tag);
	if (!found) return undefined;
	const { by } = found.event as unknown as { readonly by: Actor };
	const at = DateTime.toEpochMillis(found.envelope.at);
	const end = entries.find(({ event }) => event._tag === Erased.tag);
	return {
		by,
		at,
		progress: end
			? { state: 'finished' as const, at: DateTime.toEpochMillis(end.envelope.at) }
			: { state: 'running' as const, at }
	};
};

type Holding = readonly Domain.Event.Any[];

export const holdingOf = ({ definition }: Domain.Aggregate.Any, deletion: Deletion): Holding => {
	const own: readonly unknown[] = DELETION_PASTS.map((past) => deletion[past]);
	return definition.events.filter((event) => !own.includes(event));
};

interface Heard {
	readonly event: { readonly _tag: string; readonly id: string };
	readonly envelope: { readonly seq: number };
}

export const erasureOf = <const N extends string>(
	name: N,
	aggregate: Domain.Aggregate.Any,
	deletion: Deletion
) => {
	const { Deleted, ErasureDue, Emptied, Erased } = deletion;
	const emptied = (_: unknown, __: unknown, { id }: { readonly id: string }) => new Emptied({ id });
	const Erase = Domain.Rewrite(`Erase${name}` as `Erase${N}`, {
		of: aggregate,
		events: Object.fromEntries(holdingOf(aggregate, deletion).map(({ tag }) => [tag, emptied]))
	});
	const Policy = Domain.Policy(
		`${name}Erasure` as `${N}Erasure`,
		{
			from: aggregate,
			key: Schema.String,
			keyOf: {
				[name]: ({ event, envelope }: Heard) =>
					event._tag === ErasureDue.tag ? `${event.id}/${envelope.seq}` : event.id
			},
			on: [Deleted, ErasureDue]
		} as never
	);
	const Deletions = Domain.Projection(
		`${name}Deletions` as `${N}Deletions`,
		{
			from: [aggregate],
			key: Schema.String,
			keyOf: { [name]: ({ event }: { readonly event: { readonly id: string } }) => event.id },
			on: [Deleted, Erased]
		} as never
	);
	return { Erase, Policy, Deletions };
};
export type ErasureOf<N extends string> = ReturnType<typeof erasureOf<N>>;
export type Erasure = ErasureOf<string>;
