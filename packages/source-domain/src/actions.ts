import type * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import {
	FieldClosed,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused
} from './refusals.ts';

type Refusals = Admin.AnyAction['refusals'];

export interface Written {
	readonly schema: Admin.RecordSchema;
	readonly writes: Admin.Right;
	readonly Create: Admin.Command;
	readonly Update: Admin.Command;
	readonly Archive: Admin.Command;
}

interface Unfit {
	readonly problems: ReadonlyArray<{
		readonly fields: readonly string[];
		readonly text: string | null;
	}>;
}

interface Chosen {
	readonly chosen: ReadonlyArray<{
		readonly field: string;
		readonly id: string;
		readonly isRemoved?: boolean;
	}>;
}

interface Conflict {
	readonly record: object;
	readonly changes: ReadonlyArray<{ readonly field: string; readonly by?: string }>;
}

const SOMEBODY = 'Somebody';
const UNSEEN = 'This does not fit with a value that you may not see.';
const LONG = 80;

const shortened = (text: string) =>
	text.length > LONG ? `${text.slice(0, LONG).trim()}...` : text;

const changedText = (
	{ record, changes }: Conflict,
	{ shown }: Admin.About,
	fields: Schema.Struct.Fields
) => {
	const values = Admin.spread(fields, record);
	return changes
		.map(({ field, by = SOMEBODY }) => {
			if (!(field in values)) return `${by} changed it.`;
			const value = shown(field, values[field]);
			return value === '' ? `${by} emptied it.` : `${by} changed it to ${shortened(value)}.`;
		})
		.join(' ');
};

const refusalsFor = ({ one }: Admin.Noun, fields: Schema.Struct.Fields): Refusals => ({
	RecordExists: {
		text: () => `Another ${one} has this ID already. Close this form and create the ${one} again.`
	},
	RecordIdRefused: {
		at: ['id'],
		text: ({ reason }: { readonly reason: string }) => `A ${one} cannot have this ID: ${reason}.`
	},
	RecordMissing: { current: () => null, text: () => `This ${one} is gone.` },
	RecordArchived: {
		current: () => ({ archived: true }),
		text: ({ by }: { readonly by: string }) =>
			`${by || SOMEBODY} archived it. Nobody can change an archived ${one}.`
	},
	FieldClosed: {
		at: ({ field }: { readonly field: string }) => [field],
		text: () => 'You do not have the right to set this.'
	},
	RecordOutOfSight: {
		at: ({ fields }: { readonly fields: readonly string[] }) => fields,
		text: () => `With this, you could not open the ${one} yourself any more.`
	},
	ReferenceRefused: {
		each: (refused: Chosen) => refused.chosen.map((each) => ({ ...refused, chosen: [each] })),
		at: ({ chosen }: Chosen) => chosen.map(({ field }) => field),
		text: ({ chosen }: Chosen, { label }: Admin.About) =>
			chosen
				.map(({ field, id, isRemoved }) =>
					isRemoved
						? `You can no longer remove ${label(field, id)}. You can still save the rest.`
						: `${label(field, id)} can no longer be chosen. Choose another one.`
				)
				.join(' ')
	},
	RecordUnfit: {
		each: (unfit: Unfit) => unfit.problems.map((problem) => ({ ...unfit, problems: [problem] })),
		at: ({ problems }: Unfit) => problems.flatMap(({ fields }) => fields),
		text: ({ problems }: Unfit) => problems.map(({ text }) => text ?? UNSEEN).join(' ')
	},
	ChangedMeanwhile: {
		current: ({ record }: Conflict) => ('revision' in record ? record : undefined),
		each: (conflict: Conflict) =>
			conflict.changes.map((change) => ({ ...conflict, changes: [change] })),
		at: ({ changes }: Conflict) => changes.map(({ field }) => field),
		text: (conflict: Conflict, about: Admin.About) =>
			'revision' in conflict.record
				? changedText(conflict, about, fields)
				: `${changedText(conflict, about, fields)} Close this form and open the ${one} again.`
	}
});

const refusalsOf = (
	{ rejects }: Pick<Admin.Command, 'rejects'>,
	noun: Admin.Noun,
	fields: Schema.Struct.Fields = {}
) => {
	const texts = Object.entries(refusalsFor(noun, fields));
	const named = rejects.map((rejection) => (rejection as unknown as { tag: string }).tag);
	return Object.fromEntries(texts.filter(([tag]) => named.includes(tag)));
};

const OURS: readonly unknown[] = [
	FieldClosed,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused
];

export const withTexts = <A extends Admin.AnyAction | undefined>(
	action: A,
	noun: Admin.Noun
): A => {
	if (!action) return action;
	const { command, refusals } = action;
	const rejects = command.rejects.filter((rejection) => OURS.includes(rejection));
	const texts = { ...refusalsOf({ ...command, rejects }, noun), ...refusals };
	return Object.assign(Object.create(action), { refusals: texts });
};

const saves = (
	{ record }: { readonly record: { readonly id: string } | null },
	sent: Readonly<Record<string, unknown>>
) => record && { ...sent, ...record };

const WHILE_KEPT = { archived: [false] };

const createWith = <C extends Admin.Command, W extends Admin.Right>(
	command: C,
	right: W,
	noun: Admin.Noun
) =>
	Admin.Action<'Create', C, W, undefined, { readonly id: typeof Admin.NewId } & object, never>(
		'Create',
		{
			command,
			right,
			title: `Create ${noun.one}`,
			given: { id: Admin.NewId },
			saves,
			refusals: refusalsOf(command, noun)
		} as never
	);

const updateWith = <C extends Admin.Command, W extends Admin.Right, S extends Admin.RecordSchema>(
	command: C,
	right: W,
	on: S,
	noun: Admin.Noun
) =>
	Admin.Action<'Edit', C, W, S, never, never>('Edit', {
		command,
		right,
		on,
		title: 'Edit',
		submit: 'Save',
		when: WHILE_KEPT,
		given: { id: 'id', revision: 'revision' },
		saves,
		refusals: refusalsOf(command, noun, on.fields)
	} as never);

const archiveWith = <
	C extends Admin.Command,
	W extends Admin.Right,
	S extends Admin.RecordSchema,
	M extends boolean
>(
	command: C,
	right: W,
	on: S,
	noun: Admin.Noun,
	many: M
) =>
	Admin.Action<'Archive', C, W, S, never, never, M>('Archive', {
		command,
		right,
		on,
		many,
		title: 'Archive',
		submit: `Archive ${noun.one}`,
		dismiss: `Keep ${noun.one}`,
		when: WHILE_KEPT,
		given: { id: 'id' },
		sets: { archived: true },
		archives: true,
		text: () =>
			`It leaves the list, and nobody can change it any more. The filter "Archived" still shows it.`,
		refusals: refusalsOf(command, noun)
	} as never);

export const actionsFor = <const O extends Written, M extends boolean = false>(
	{ schema, writes, Create, Update, Archive }: O,
	noun: Admin.Noun,
	many: M
) => ({
	create: createWith<O['Create'], O['writes']>(Create, writes, noun),
	update: updateWith<O['Update'], O['writes'], O['schema']>(Update, writes, schema, noun),
	archive: archiveWith<O['Archive'], O['writes'], O['schema'], M>(
		Archive,
		writes,
		schema,
		noun,
		many
	)
});
