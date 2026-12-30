import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { pairIn } from './link-ids.ts';
import {
	FieldClosed,
	FileRefused,
	LinkExists,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordTaken,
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
	readonly Restore?: Admin.Command;
	readonly deletes?: Admin.Right;
	readonly Delete?: Admin.Command;
}

export type OnMany = 'Archive' | 'Restore' | 'Delete';
type Offers<M, Name> = [Name] extends [M] ? true : false;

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
		readonly isGone?: boolean;
	}>;
}

interface Linked {
	readonly chosen: ReadonlyArray<{
		readonly field: string;
		readonly id: string;
		readonly link: string;
		readonly other?: { readonly field: string; readonly id: string };
	}>;
}

interface Refused {
	readonly field: string;
	readonly text: string;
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
			const list = Admin.ownerOf(fields, field);
			if ((Admin.partsIn(fields[list]) ?? Admin.holdsEntries(fields[list])) && list in values) {
				if (field === list) return `${by} changed the order.`;
				if (!(field in values)) return `${by} removed it.`;
				if (values[field] instanceof Object) return `${by} changed it.`;
			}
			if (!(field in values)) return `${by} changed it.`;
			const value = shown(field, values[field]);
			return value === '' ? `${by} emptied it.` : `${by} changed it to ${shortened(value)}.`;
		})
		.join(' ');
};

const refusalsFor = ({ one }: Admin.Noun, fields: Schema.Struct.Fields): Refusals => ({
	RecordExists: {
		at: ['id'],
		text: () => `Another ${one} has this ID already. Close this form and create the ${one} again.`
	},
	RecordTaken: {
		at: ({ field }: { readonly field: string }) => [field],
		text: ({ field }: { readonly field: string }) =>
			`This ${Admin.wordsOf(field).toLowerCase()} is taken.`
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
	RecordNotArchived: {
		current: () => ({ archived: false }),
		text: () => `This ${one} is back already, so there is nothing to restore.`
	},
	FieldClosed: {
		at: ({ field }: { readonly field: string }) => [field],
		text: () => 'You do not have the right to set this.'
	},
	RecordOutOfSight: {
		at: ({ fields }: { readonly fields: readonly string[] }) => fields,
		text: () => `With this, you could not open the ${one} yourself any more.`
	},
	FileRefused: {
		at: ({ field }: Refused) => [Admin.ownerOf(fields, field)],
		text: ({ text }: Refused) => text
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
	LinkExists: {
		each: (refused: Linked) => refused.chosen.map((each) => ({ ...refused, chosen: [each] })),
		at: ({ chosen }: Linked) => chosen.map(({ field }) => field),
		text: ({ chosen }: Linked, { label }: Admin.About) =>
			chosen
				.map(({ field, id, other }) =>
					other
						? `${label(field, id)} is linked with ${label(other.field, other.id)} already.`
						: `${label(field, id)} is linked already. Choose another one.`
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

const unique = (texts: readonly string[]) => [...new Set(texts)];

export const fieldAt = (fields: Schema.Struct.Fields, path: string) => {
	const owner = Admin.ownerOf(fields, path);
	const field = Admin.fieldOf(owner, fields[owner] ?? Schema.Never);
	const [, , inner] = path.split('.');
	const part = field.parts?.fields.find(({ id }) => id === inner);
	const text = field.texts.find(({ id }) => id === path);
	return { field, within: part ?? text, title: part?.title ?? text?.language?.name ?? text?.title };
};

export const titlesAt = (fields: Schema.Struct.Fields, paths: readonly string[]) => {
	const titles = paths.map((path) => {
		const { field, title } = fieldAt(fields, path);
		return title === undefined ? field.title : `${field.title}, ${title}`;
	});
	return titles.length === 0 ? '' : `${unique(titles).join(', ')}: `;
};

const refusalsToRestore = (noun: Admin.Noun, fields: Schema.Struct.Fields): Refusals => ({
	...refusalsFor(noun, fields),
	ReferenceRefused: {
		text: ({ chosen }: Chosen, { label }: Admin.About) =>
			unique(
				chosen.map(({ field, id, isGone }) => {
					const at = titlesAt(fields, field === '' ? [] : [field]);
					if (isGone)
						return `${at}The record named here is gone. Create a new ${noun.one} without it.`;
					if (id === '')
						return `${at}You may not see the archived record named here. Ask somebody who may see it to restore it first.`;
					const name = label(field, id);
					return `${at}${name === id ? 'The record named here' : name} is archived. Restore that one first.`;
				})
			).join(' ')
	},
	RecordUnfit: {
		text: ({ problems }: Unfit) =>
			[
				...problems.map(({ fields: at, text }) => `${titlesAt(fields, at)}${text ?? UNSEEN}`),
				`Nobody can change an archived ${noun.one}, so create a new one.`
			].join(' ')
	}
});

const refusalsToDelete = (noun: Admin.Noun, fields: Schema.Struct.Fields): Refusals => ({
	...refusalsFor(noun, fields),
	RecordNotArchived: {
		current: () => ({ archived: false }),
		text: () => `This ${noun.one} is active. Archive it before you delete it.`
	}
});

const refusalsOf = (
	{ rejects }: Pick<Admin.Command, 'rejects'>,
	noun: Admin.Noun,
	fields: Schema.Struct.Fields = {},
	refusalsWith = refusalsFor
) => {
	const texts = Object.entries(refusalsWith(noun, fields));
	const named = rejects.map((rejection) => (rejection as unknown as { tag: string }).tag);
	return Object.fromEntries(texts.filter(([tag]) => named.includes(tag)));
};

const OURS: readonly unknown[] = [
	FieldClosed,
	FileRefused,
	LinkExists,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordTaken,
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

const changed = ({ changed }: { readonly changed?: readonly string[] }) => changed;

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
	Object.assign(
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
		} as never),
		{ changed }
	);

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
	many: M,
	isBack: boolean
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
			isBack
				? 'It will leave the list. You can restore it.'
				: 'It will leave the list. The list "Archived" will still show it.',
		refusals: refusalsOf(command, noun)
	} as never);

const restoreWith = <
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
	Admin.Action<'Restore', C, W, S, never, never, M>('Restore', {
		command,
		right,
		on,
		many,
		title: 'Restore',
		submit: `Restore ${noun.one}`,
		given: { id: 'id' },
		restores: true,
		refusals: refusalsOf(command, noun, on.fields, refusalsToRestore)
	} as never);

const deleteWith = <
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
	Admin.Action<'Delete', C, W, S, never, never, M>('Delete', {
		command,
		right,
		on,
		many,
		title: 'Delete',
		submit: `Delete ${noun.one}`,
		dismiss: `Keep ${noun.one}`,
		danger: true,
		when: { archived: [true] },
		given: { id: 'id' },
		removes: true,
		done: 'deleted',
		text: () => 'Nobody will be able to restore it.',
		refusals: refusalsOf(command, noun, on.fields, refusalsToDelete)
	} as never);

export const actionsFor = <const O extends Written, M extends OnMany = never>(
	{ schema, writes, Create, Update, Archive, Restore, deletes, Delete }: O,
	noun: Admin.Noun,
	onMany: readonly M[]
) => {
	const isOnMany = (name: OnMany) => onMany.some((each) => each === name);
	return {
		create: createWith<O['Create'], O['writes']>(Create, writes, noun),
		update: updateWith<O['Update'], O['writes'], O['schema']>(Update, writes, schema, noun),
		archive: archiveWith<O['Archive'], O['writes'], O['schema'], Offers<M, 'Archive'>>(
			Archive,
			writes,
			schema,
			noun,
			isOnMany('Archive') as Offers<M, 'Archive'>,
			Restore !== undefined
		),
		restore: (Restore &&
			restoreWith(
				Restore,
				writes,
				schema,
				noun,
				isOnMany('Restore') as Offers<M, 'Restore'>
			)) as O extends { readonly Restore: infer C extends Admin.Command }
			? ReturnType<typeof restoreWith<C, O['writes'], O['schema'], Offers<M, 'Restore'>>>
			: undefined,
		remove: (Delete &&
			deletes &&
			deleteWith(
				Delete,
				deletes,
				schema,
				noun,
				isOnMany('Delete') as Offers<M, 'Delete'>
			)) as O extends {
			readonly Delete: infer C extends Admin.Command;
			readonly deletes: infer D extends Admin.Right;
		}
			? ReturnType<typeof deleteWith<C, D, O['schema'], Offers<M, 'Delete'>>>
			: undefined
	};
};

export interface WrittenLink {
	readonly schema: Admin.RecordSchema;
	readonly writes: Admin.Right;
	readonly between: readonly [string, string];
	readonly editable: readonly string[];
	readonly Add: Admin.Command;
	readonly Update: Admin.Command;
	readonly Remove: Admin.Command;
}

const addWith = <C extends Admin.Command, W extends Admin.Right>(
	command: C,
	right: W,
	noun: Admin.Noun,
	[first, second]: WrittenLink['between']
) =>
	Admin.Action<'Add', C, W, undefined, { readonly chosen: never } & object, never>('Add', {
		command,
		right,
		title: `Add ${noun.other}`,
		submit: 'Add',
		given: { chosen: 'chosen' },
		saves: ({ ids: [id = ''] }: { readonly ids: readonly string[] }) => {
			const pair = pairIn(id);
			return pair ? { id, [first]: pair[0], [second]: pair[1] } : null;
		},
		done: 'added',
		refusals: refusalsOf(command, noun)
	} as never);

const editWith = <C extends Admin.Command, W extends Admin.Right, S extends Admin.RecordSchema>(
	command: C,
	right: W,
	on: S,
	noun: Admin.Noun
) =>
	Admin.Action<'Edit', C, W, S, never, never>('Edit', {
		command,
		right,
		on,
		title: `Edit ${noun.one}`,
		submit: 'Save',
		given: { id: 'id', revision: 'revision' },
		saves,
		refusals: refusalsOf(command, noun, on.fields)
	} as never);

const removeWith = <C extends Admin.Command, W extends Admin.Right, S extends Admin.RecordSchema>(
	command: C,
	right: W,
	on: S,
	noun: Admin.Noun,
	[first, second]: WrittenLink['between']
) =>
	Admin.Action<'Remove', C, W, S, never, never>('Remove', {
		command,
		right,
		on,
		title: `Remove ${noun.one}`,
		submit: `Remove ${noun.one}`,
		dismiss: `Keep ${noun.one}`,
		danger: true,
		given: { id: 'id' },
		removes: true,
		done: 'removed',
		text: (_: never, label: (field: string) => string) =>
			`${label(first)} and ${label(second)} will no longer be linked. Both will stay.`,
		refusals: refusalsOf(command, noun)
	} as never);

export const linkActionsFor = <const O extends WrittenLink>(
	{ schema, writes, between, editable, Add, Update, Remove }: O,
	noun: Admin.Noun
) => ({
	create: addWith<O['Add'], O['writes']>(Add, writes, noun, between),
	update: (editable.length > 0
		? editWith<O['Update'], O['writes'], O['schema']>(Update, writes, schema, noun)
		: undefined) as ReturnType<typeof editWith<O['Update'], O['writes'], O['schema']>>,
	archive: undefined,
	restore: undefined,
	remove: removeWith<O['Remove'], O['writes'], O['schema']>(Remove, writes, schema, noun, between)
});
