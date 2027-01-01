import type { Html } from 'effect/ui/html';
import {
	ClippedText,
	cn,
	Skeleton,
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow
} from '#repo/components/internal';
import { namesIn, partsHeldIn, type Field, type Part, type StoredFile } from '#repo/core/internal';
import type { AnyBoundField } from './bind.ts';
import { besideArchived } from './beside-archived.ts';
import { LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType, FileOf, HrefOf, IsArchived, Shown } from './type.ts';

type Counted = readonly object[];
type HeldParts = ReadonlyArray<{ readonly id: string }>;

const countOf = ({ field: { parts }, value }: Pick<Shown<Counted>, 'field' | 'value'>) => {
	const { one = 'entry', other = 'entries' } = parts?.noun ?? {};
	return `${value.length} ${value.length === 1 ? one : other}`;
};

export const held = <Value extends object>(
	textOf: (shown: Pick<Shown<Value>, 'field' | 'value'>) => string
): FieldType<Value> => ({
	size: 'wide',
	width: 110,
	skeleton: TextSkeleton,
	cell: (h, shown) => ClippedText(h, textOf(shown)),
	display: (h, shown) => ClippedText(h, textOf(shown)),
	text: textOf,
	input: (h, entered) => LockedInput(h, entered),
	draft: (value) => JSON.stringify(value),
	parse: (draft) => JSON.parse(draft === '' ? '[]' : draft)
});

export const counted = <Value extends Counted>() => held<Value>(countOf);

export const parts = counted<HeldParts>();

const fileName = ({ value }: { readonly value: StoredFile | string }) =>
	typeof value === 'string' ? value : value.name;

export const file: FieldType<StoredFile> = {
	...held<StoredFile>(fileName),
	size: 'long',
	width: 180,
	parse: (draft) => (draft === '' ? undefined : JSON.parse(draft))
};

export const picture: FieldType<StoredFile> = {
	...file,
	width: 110,
	skeleton: (h) => Skeleton(h, { class: 'size-8 rounded-sm' })
};

const LINK =
	'block w-fit rounded-sm underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

interface Given<Msg, R> {
	readonly value: unknown;
	readonly label?: string | undefined;
	readonly now?: number | undefined;
	readonly hrefOf?: HrefOf | undefined;
	readonly isArchived?: IsArchived | undefined;
	readonly fileOf?: FileOf<Msg, R> | undefined;
}

export const PartsTable = <Msg, R = never>(
	h: Html.H<Msg>,
	{ id, title }: Field,
	columns: readonly AnyBoundField[],
	{ value, label, now, hrefOf, isArchived, fileOf }: Given<Msg, R>
) => {
	const labels = namesIn(label);
	const names = new Map(columns.map((column) => [column.id, namesIn(labels.get(column.id))]));
	const drawn = (column: AnyBoundField, part: Part) => {
		const { relation } = column;
		const held = part[column.id];
		const name = names.get(column.id)?.get(String(held));
		const content = column.display(h, {
			value: held,
			label: name,
			now,
			fileOf: fileOf && ((file) => fileOf(file, `${part.id} ${column.id}`, column.as))
		});
		const at = `${id}.${column.id}`;
		const href = relation && typeof held === 'string' ? hrefOf?.(held, relation, at) : undefined;
		const named =
			href === undefined ? content : h.a.class(LINK).attr('href', href).children(content);
		return relation && typeof held === 'string' && isArchived?.(held, at)
			? besideArchived(h, named)
			: named;
	};
	return Table(h, { container: 'rounded-md border', holds: { id, title } }).children(
		TableHeader(h).children(
			TableRow(h).children(
				columns.map((column) =>
					TableHead(h, { class: column.align && 'text-right' })
						.key(column.id)
						.attr('scope', 'col')
						.children(column.title)
				)
			)
		),
		TableBody(h).children(
			partsHeldIn(value).map((part) =>
				TableRow(h)
					.key(part.id)
					.children(
						columns.map((column) =>
							TableCell(h, {
								class: cn(
									'max-w-80 min-w-20 align-top whitespace-normal',
									column.align && 'text-right'
								)
							})
								.key(column.id)
								.children(drawn(column, part))
						)
					)
			)
		)
	);
};
