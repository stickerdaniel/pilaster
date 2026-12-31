import { ownerOf, REASON_TITLE, type Field, type RecordSchema } from '#repo/core/internal';
import type { AnyBoundField, FieldTypes } from '#repo/fields/internal';
import type { Kit } from '../pages/kit.ts';
import { matched, targetsOf, type Target, type Way } from './columns.ts';
import { columnIn, type Column } from './values.ts';

export const ID = 'id';

interface Needed extends Pick<Field, 'id' | 'title'> {
	readonly isClosed: boolean;
}

export interface Takes {
	readonly schema: RecordSchema;
	readonly types: FieldTypes;
	readonly by: string | undefined;
	readonly targets: readonly Target[];
	readonly closed: ReadonlyArray<Target & { readonly why: string }>;
	readonly secrets: readonly Target[];
	readonly counted: readonly string[];
	readonly required: readonly Needed[];
	readonly field: (id: string) => AnyBoundField;
	readonly fits: (id: string, value: unknown) => boolean;
	readonly titleOf: (id: string) => string;
}

export const ownerIn = ({ field: { id, within } }: Target) => within?.of ?? id;

export const takesOf = (kit: Kit, person: string): Takes => {
	const { fields } = kit.resource.schema;
	const inputsOf = (action: Kit['create']) => (action ? Object.values(kit.inputs(action)) : []);
	const created = inputsOf(kit.create);
	const settable = new Set(
		[...created, ...inputsOf(kit.update)].map(({ id }) => ownerOf(fields, id))
	);
	const shown = Object.keys(fields).filter((id) => id !== ID && kit.mayShow(person)(id));
	const isSecret = (id: string) => kit.field(id).kind === 'secret';
	const isOpen = (id: string) => settable.has(id) && !isSecret(id) && !kit.staysClosed(id, person);
	const needed = created.filter(
		({ optional, initial, madeOnSave }) => !optional && initial === undefined && !madeOnSave
	);
	const required = [...new Set(needed.map(({ id }) => ownerOf(fields, id)))].filter(
		(id) => id !== ID && id in fields && !kit.field(id).optional
	);
	const idField = kit.field(ID);
	return {
		schema: kit.resource.schema,
		types: kit.types,
		by: kit.whole.imports?.by,
		targets: [
			{ field: idField, title: 'ID', names: ['ID', ID, idField.title], others: [] },
			...targetsOf(shown.filter(isOpen).map(kit.field))
		],
		closed: targetsOf(shown.filter((id) => !isOpen(id)).map(kit.field)).map((target) => ({
			...target,
			why: isSecret(ownerIn(target))
				? 'It holds a secret, so nothing of it will reach the server. Type it in the form of the record.'
				: settable.has(ownerIn(target))
					? 'You may see it, but not set it. The import will leave it out.'
					: 'Nobody fills it in. The import will leave it out.'
		})),
		secrets: targetsOf(Object.keys(fields).filter(isSecret).map(kit.field)),
		counted: kit
			.trendsFor(person)
			.flatMap(({ title, metric }) => (metric.period === undefined ? [title.trim()] : [])),
		required: required.map((id) => ({
			id,
			title: kit.field(id).title,
			isClosed: !shown.includes(id) || !isOpen(id)
		})),
		field: kit.field,
		fits: kit.fits,
		titleOf: (id) => (id === ID ? 'ID' : id in fields ? kit.field(id).title : id)
	};
};

export type Stands =
	| { readonly _tag: 'Unknown' }
	| { readonly _tag: 'Left' }
	| { readonly _tag: 'Passed'; readonly why: string | undefined }
	| Exclude<Column, { readonly _tag: 'LeftOut' }>;

export interface FileColumn {
	readonly at: number;
	readonly head: string;
	readonly target: Target | undefined;
	readonly way: Way | undefined;
	readonly stands: Stands;
	readonly asked?: Undecided | undefined;
}

type Undecided = Extract<Stands, { readonly _tag: 'Undecided' }>;

const COUNTED = 'Counted from other records. The import will leave it out.';
const WROTE_IT = 'An earlier import wrote these reasons. The import will leave them out.';

export const matchedIn = (heads: readonly string[], { targets, closed }: Takes) =>
	matched(heads, [...targets, ...closed]);

export const standsOf = (
	{ types, closed, counted }: Takes,
	{ head, target, way }: Pick<FileColumn, 'head' | 'target' | 'way'>,
	cells: () => readonly string[]
): Stands => {
	if (!target) {
		if (head.trim() === REASON_TITLE) return { _tag: 'Passed', why: WROTE_IT };
		if (counted.includes(head.trim())) return { _tag: 'Passed', why: COUNTED };
		const isBlank = head.trim() === '' && cells().every((cell) => cell.trim() === '');
		return isBlank ? { _tag: 'Passed', why: undefined } : { _tag: 'Unknown' };
	}
	const shut = closed.find(({ field }) => field.id === target.field.id);
	if (shut) return { _tag: 'Passed', why: shut.why };
	const column = columnIn(types, target, [...new Set(cells())], way);
	return column._tag === 'LeftOut' ? { _tag: 'Passed', why: column.reason } : column;
};

export const isIn = ({ stands }: FileColumn) =>
	stands._tag === 'Decided' || stands._tag === 'Undecided';

export const missingIn = ({ required }: Takes, columns: readonly FileColumn[]) => {
	const held = new Set(
		columns.flatMap((column) => (column.target && isIn(column) ? [ownerIn(column.target)] : []))
	);
	return required.filter(({ id }) => !held.has(id));
};

export const openThings = (takes: Takes, columns: readonly FileColumn[]) => {
	const count = (tag: Stands['_tag']) => columns.filter(({ stands }) => stands._tag === tag).length;
	const missing = missingIn(takes, columns);
	const closed = missing.filter(({ isClosed }) => isClosed).length;
	return count('Undecided') + closed + Math.max(count('Unknown'), missing.length - closed);
};
