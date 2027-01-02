import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { pairIn } from './link-ids.ts';
import {
	FieldClosed,
	FileRefused,
	GapFull,
	LinkExists,
	OrderChanged,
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
	readonly Archive?: Admin.Command;
	readonly Restore?: Admin.Command;
	readonly deletes?: Admin.Right;
	readonly Delete?: Admin.Command;
	readonly Reorder?: Admin.Command;
}

export type OnMany = 'Archive' | 'Restore' | 'Delete';
type Offers<M, Name> = [Name] extends [M] ? true : false;

type Archivable = Written & { readonly Archive: Admin.Command };
type Restorable = Written & { readonly Restore: Admin.Command };
type Deletable = Written & { readonly Delete: Admin.Command; readonly deletes: Admin.Right };

interface ChangedFields {
	readonly changed?: readonly string[];
}

export interface CreateOf<O extends Written> extends Admin.ActionClass<
	'Create',
	O['Create'],
	O['writes'],
	undefined,
	{ readonly id: typeof Admin.NewId },
	never
> {
	readonly actionName: 'Create';
}
export interface UpdateOf<O extends Written> extends Admin.ActionClass<
	'Edit',
	O['Update'],
	O['writes'],
	O['schema'],
	never,
	never
> {
	readonly actionName: 'Edit';
	readonly changed: (reply: ChangedFields) => readonly string[] | undefined;
}
export interface ArchiveOf<O extends Archivable, M> extends Admin.ActionClass<
	'Archive',
	O['Archive'],
	O['writes'],
	O['schema'],
	never,
	never,
	Offers<M, 'Archive'>
> {
	readonly actionName: 'Archive';
}
export interface RestoreOf<O extends Restorable, M> extends Admin.ActionClass<
	'Restore',
	O['Restore'],
	O['writes'],
	O['schema'],
	never,
	never,
	Offers<M, 'Restore'>
> {
	readonly actionName: 'Restore';
}
export interface DeleteOf<O extends Deletable, M> extends Admin.ActionClass<
	'Delete',
	O['Delete'],
	O['deletes'],
	O['schema'],
	never,
	never,
	Offers<M, 'Delete'>
> {
	readonly actionName: 'Delete';
}

export interface ActionsFor<O extends Written, M> {
	readonly create: CreateOf<O>;
	readonly update: UpdateOf<O>;
	readonly archive: O extends Archivable ? ArchiveOf<O, M> : undefined;
	readonly restore: O extends Restorable ? RestoreOf<O, M> : undefined;
	readonly remove: O extends Deletable ? DeleteOf<O, M> : undefined;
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
		readonly isGone?: boolean;
		readonly unfit?: { readonly follows: readonly string[]; readonly sent: boolean };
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

interface Taken {
	readonly field: string;
	readonly others?: readonly string[];
	readonly reason?: 'archived' | 'filling';
}

const SOMEBODY = 'Somebody';
const UNSEEN = 'This does not fit with a value that you may not see.';
const LONG = 80;
const and = new Intl.ListFormat('en');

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

const heldAt = (fields: Schema.Struct.Fields, path: string) => {
	const { field: held, within, title = held.title } = fieldAt(fields, path);
	return { title: title.toLowerCase(), isReference: (within ?? held).relation !== undefined };
};

const reasonAt = (schema: Admin.RecordSchema, path: string) => {
	const [list = '', , inner] = path.split('.');
	return Admin.offersIn(schema)[inner === undefined ? path : Admin.pathOf(list, inner)]?.because;
};

export const misfitText = (
	schema: Admin.RecordSchema,
	field: string,
	name: string,
	{ follows, sent }: NonNullable<Chosen['chosen'][number]['unfit']>
) => {
	const { fields } = schema;
	const { title } = heldAt(fields, field);
	const followed = follows.map((path) => heldAt(fields, path));
	const [first, ...more] = followed;
	const others =
		first && more.length === 0
			? `the ${first.title}`
			: and.format(
					follows.map((path) => {
						const { field, title = field.title } = fieldAt(fields, path);
						return title;
					})
				);
	if (field === '')
		return `A value that you may not see depends on ${others}. Ask somebody who may change it.`;
	if (!sent) return `Choose the ${title} again, because it depends on ${others}.`;
	const because = reasonAt(schema, field);
	if (because) return `${name} does not fit. ${because} Choose another one.`;
	if (!first) return `${name} cannot be chosen here. Choose another one.`;
	if (more.length > 0) return `${name} does not fit ${others}. Choose another one.`;
	const wanted = first.isReference ? `of this ${first.title}` : `that fits ${others}`;
	return `${name} does not fit ${others}. Choose ${Admin.withArticle(title)} ${wanted}.`;
};

const refusalsFor = ({ one, other }: Admin.Noun, schema: Admin.RecordSchema): Refusals => {
	const { fields } = schema;
	return {
		RecordExists: {
			at: ['id'],
			text: () => `Another ${one} has this ID already. Close this form and create the ${one} again.`
		},
		RecordTaken: {
			at: ({ field }: { readonly field: string }) => [field],
			text: ({ field, others = [], reason }: Taken) => {
				if (reason === 'filling')
					return `The list of ${other} is still being filled. Try again in a few minutes.`;
				const held = others.map((each) => heldAt(fields, each));
				const plain = held.filter(({ isReference }) => !isReference);
				const what = [heldAt(fields, field), ...plain].map(({ title }) => title).join(' and ');
				const places = held.filter(({ isReference }) => isReference);
				const where = places.map(({ title }, at) => ` ${at === 0 ? 'in' : 'and'} this ${title}`);
				return reason === 'archived'
					? `An archived ${one} has this ${what}${where.join('')}.`
					: `This ${what} ${plain.length > 0 ? 'are' : 'is'} taken${where.join('')}.`;
			}
		},
		RecordIdRefused: {
			at: ['id'],
			text: ({ reason }: { readonly reason: string }) => `A ${one} cannot have this ID: ${reason}.`
		},
		RecordMissing: { current: () => null, text: () => `This ${one} is gone.` },
		OrderChanged: { text: () => 'The list has changed.' },
		GapFull: { text: () => 'Move both neighbours first.' },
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
					.map(({ field, id, isRemoved, unfit }) => {
						if (unfit) return misfitText(schema, field, label(field, id), unfit);
						return isRemoved
							? `You can no longer remove ${label(field, id)}. You can still save the rest.`
							: `${label(field, id)} can no longer be chosen. Choose another one.`;
					})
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
	};
};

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

const refusalsToRestore = (noun: Admin.Noun, schema: Admin.RecordSchema): Refusals => ({
	...refusalsFor(noun, schema),
	ReferenceRefused: {
		text: ({ chosen }: Chosen, { label }: Admin.About) =>
			unique(
				chosen.map(({ field, id, isGone }) => {
					const at = titlesAt(schema.fields, field === '' ? [] : [field]);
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
				...problems.map(
					({ fields: at, text }) => `${titlesAt(schema.fields, at)}${text ?? UNSEEN}`
				),
				`Nobody can change an archived ${noun.one}, so create a new one.`
			].join(' ')
	}
});

const refusalsToDelete = (noun: Admin.Noun, schema: Admin.RecordSchema): Refusals => ({
	...refusalsFor(noun, schema),
	RecordNotArchived: {
		current: () => ({ archived: false }),
		text: () => `This ${noun.one} is active. Archive it before you delete it.`
	}
});

const NO_RECORD: Admin.RecordSchema = Schema.Struct({ id: Schema.String });

const refusalsOf = (
	{ rejects }: Pick<Admin.Command, 'rejects'>,
	noun: Admin.Noun,
	schema: Admin.RecordSchema = NO_RECORD,
	refusalsWith = refusalsFor
) => {
	const texts = Object.entries(refusalsWith(noun, schema));
	const named = rejects.map((rejection) => (rejection as unknown as { tag: string }).tag);
	return Object.fromEntries(texts.filter(([tag]) => named.includes(tag)));
};

const OURS: readonly unknown[] = [
	FieldClosed,
	FileRefused,
	GapFull,
	LinkExists,
	OrderChanged,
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
	const texts = { ...refusalsOf({ ...command, rejects }, noun, action.on), ...refusals };
	return Object.assign(Object.create(action), { refusals: texts });
};

const saves = (
	{ record }: { readonly record: { readonly id: string } | null },
	sent: Readonly<Record<string, unknown>>
) => record && { ...sent, ...record };

const savesOn = (schema: Admin.RecordSchema) => {
	const { fields } = schema;
	const { when } = Admin.useIn(schema);
	return (
		reply: Parameters<typeof saves>[0] & Partial<ChangedFields>,
		sent: Parameters<typeof saves>[1]
	) => {
		const followed = (reply.changed ?? [])
			.map((path) => Admin.ownerOf(fields, path))
			.filter((field) => field in when && !(field in sent))
			.map((field) => [field, Admin.unusedValueOf(schema, field)]);
		return saves(reply, { ...sent, ...Object.fromEntries(followed) });
	};
};

const changed = ({ changed }: ChangedFields) => changed;

const createWith = (
	command: Admin.Command,
	right: Admin.Right,
	noun: Admin.Noun,
	schema: Admin.RecordSchema
) =>
	Admin.Action('Create', {
		command,
		right,
		title: `Create ${noun.one}`,
		given: { id: Admin.NewId },
		saves,
		refusals: refusalsOf(command, noun, schema)
	} as never);

const updateWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun
) =>
	Object.assign(
		Admin.Action('Edit', {
			command,
			right,
			on,
			title: 'Edit',
			submit: 'Save',
			when: { archived: [false] },
			given: { id: 'id', revision: 'revision' },
			saves: savesOn(on),
			refusals: refusalsOf(command, noun, on)
		} as never),
		{ changed }
	);

const archiveWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun,
	many: boolean,
	isBack: boolean
) =>
	Admin.Action('Archive', {
		command,
		right,
		on,
		many,
		title: 'Archive',
		submit: `Archive ${noun.one}`,
		dismiss: `Keep ${noun.one}`,
		given: { id: 'id' },
		archives: true,
		text: () =>
			isBack
				? 'It will leave the list. You can restore it.'
				: 'It will leave the list. The list "Archived" will still show it.',
		refusals: refusalsOf(command, noun)
	} as never);

const restoreWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun,
	many: boolean
) =>
	Admin.Action('Restore', {
		command,
		right,
		on,
		many,
		title: 'Restore',
		submit: `Restore ${noun.one}`,
		given: { id: 'id' },
		restores: true,
		refusals: refusalsOf(command, noun, on, refusalsToRestore)
	} as never);

export const moveFor = ({ Reorder, writes, schema }: Written, noun: Admin.Noun) =>
	Reorder &&
	(Admin.Action('Reorder', {
		command: Reorder,
		right: writes,
		on: schema,
		title: 'Move to …',
		submit: 'Move',
		when: { archived: [false] },
		given: { id: 'id' },
		refusals: refusalsOf(Reorder, noun)
	} as never) as Admin.AnyAction);

const deleteWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun,
	many: boolean
) =>
	Admin.Action('Delete', {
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
		refusals: refusalsOf(command, noun, on, refusalsToDelete)
	} as never);

export const actionsFor = <const O extends Written, M extends OnMany = never>(
	{ schema, writes, Create, Update, Archive, Restore, deletes, Delete }: O,
	noun: Admin.Noun,
	onMany: readonly M[]
) => {
	const isOnMany = (name: OnMany) => onMany.some((each) => each === name);
	return {
		create: createWith(Create, writes, noun, schema),
		update: updateWith(Update, writes, schema, noun),
		archive:
			Archive &&
			archiveWith(Archive, writes, schema, noun, isOnMany('Archive'), Restore !== undefined),
		restore: Restore && restoreWith(Restore, writes, schema, noun, isOnMany('Restore')),
		remove: Delete && deletes && deleteWith(Delete, deletes, schema, noun, isOnMany('Delete'))
	} as unknown as ActionsFor<O, M>;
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

export interface AddOf<O extends WrittenLink> extends Admin.ActionClass<
	'Add',
	O['Add'],
	O['writes'],
	undefined,
	{ readonly chosen: never },
	never
> {
	readonly actionName: 'Add';
}
export interface EditOf<O extends WrittenLink> extends Admin.ActionClass<
	'Edit',
	O['Update'],
	O['writes'],
	O['schema'],
	never,
	never
> {
	readonly actionName: 'Edit';
}
export interface RemoveOf<O extends WrittenLink> extends Admin.ActionClass<
	'Remove',
	O['Remove'],
	O['writes'],
	O['schema'],
	never,
	never
> {
	readonly actionName: 'Remove';
}

export interface LinkActionsFor<O extends WrittenLink> {
	readonly create: AddOf<O>;
	readonly update: EditOf<O>;
	readonly archive: undefined;
	readonly restore: undefined;
	readonly remove: RemoveOf<O>;
}

const addWith = (
	command: Admin.Command,
	right: Admin.Right,
	noun: Admin.Noun,
	[first, second]: WrittenLink['between'],
	schema: Admin.RecordSchema
) =>
	Admin.Action('Add', {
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
		refusals: refusalsOf(command, noun, schema)
	} as never);

const editWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun
) =>
	Admin.Action('Edit', {
		command,
		right,
		on,
		title: `Edit ${noun.one}`,
		submit: 'Save',
		given: { id: 'id', revision: 'revision' },
		saves: savesOn(on),
		refusals: refusalsOf(command, noun, on)
	} as never);

const removeWith = (
	command: Admin.Command,
	right: Admin.Right,
	on: Admin.RecordSchema,
	noun: Admin.Noun,
	[first, second]: WrittenLink['between']
) =>
	Admin.Action('Remove', {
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
) =>
	({
		create: addWith(Add, writes, noun, between, schema),
		update: editable.length > 0 ? editWith(Update, writes, schema, noun) : undefined,
		archive: undefined,
		restore: undefined,
		remove: removeWith(Remove, writes, schema, noun, between)
	}) as unknown as LinkActionsFor<O>;
