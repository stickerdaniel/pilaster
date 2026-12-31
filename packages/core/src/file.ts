import * as ByteSize from 'effect/ByteSize';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { present } from './ast.ts';
import { CHECKED } from './checked.ts';
import { refuse } from './declare.ts';
import { fieldsOfPart, partsIn, partsOf, type PartHeldIn } from './part-list.ts';
import { pathOf } from './paths.ts';

export interface PictureShape {
	readonly width: number;
	readonly height: number;
}

export interface FileSetup {
	readonly accept: readonly string[];
	readonly most: number;
	readonly small?: true;
	readonly shape?: PictureShape;
	readonly leastWidth?: number;
}

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly file?: FileSetup | undefined;
		}
	}
}

const LONGEST_NAME = 255;
const LONGEST_KEY = 700;
const LONGEST_TYPE = 255;
const LARGEST = 5_000_000_000;
export const MOST_PIXELS = 16_777_216;

const Bytes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const StoredFile = Schema.Struct({
	key: Schema.String.check(Schema.isBetweenLength(1, LONGEST_KEY)),
	name: Schema.String.check(Schema.isBetweenLength(1, LONGEST_NAME)),
	type: Schema.String.check(Schema.isBetweenLength(1, LONGEST_TYPE)),
	size: Bytes
});
export type StoredFile = typeof StoredFile.Type;

type FileFields = (typeof StoredFile)['fields'];

export interface AttachmentField extends Schema.Struct<FileFields> {
	readonly Rebuild: AttachmentField;
	readonly '~admin/Attachment': true;
}

export interface PictureField extends AttachmentField {
	readonly Rebuild: PictureField;
	readonly '~admin/Picture': true;
}

export type IsAttachment<Field, Marked = AttachmentField> = Field extends Marked
	? true
	: Field extends
				| { readonly schema: infer Inner }
				| { readonly to: infer Inner }
				| { readonly members: readonly [infer Inner, Schema.Null] }
		? IsAttachment<Inner, Marked>
		: false;

type HoldsIn<Fields, Marked> = {
	readonly [Field in keyof Fields]: [PartHeldIn<Fields[Field]>] extends [never]
		? IsAttachment<Fields[Field], Marked>
		: HoldsFile<PartHeldIn<Fields[Field]>, Marked>;
}[keyof Fields];

export type HoldsFile<S, Marked = AttachmentField> = S extends { readonly fields: infer Fields }
	? true extends HoldsIn<Fields, Marked>
		? true
		: false
	: false;

const TYPE = /^[a-z]+\/(\*|[a-z0-9][a-z0-9.+-]*)$/;

const bytesOf = (most: ByteSize.Input) => {
	const bytes = Option.getOrUndefined(ByteSize.fromInput(most));
	return bytes !== undefined && bytes >= 1n && bytes <= BigInt(LARGEST)
		? ByteSize.toNumberUnsafe(bytes)
		: refuse(
				`A file has 1 byte to 5 GB, and most: ${String(most)} is none of them. Write it as '20 MB' or as a number of bytes`
			);
};

const checkTypes = (accept: readonly string[]) => {
	const unfit = accept.find((type) => !TYPE.test(type));
	if (unfit !== undefined)
		refuse(
			`A file field accepts types such as application/pdf or image/*, and ${unfit} is none of them. Leave accept out to take every type`
		);
};

const isWhole = (side: number) => Number.isInteger(side) && side > 0;

const checkShape = ({ width, height }: PictureShape, leastWidth: number | undefined) => {
	if (!isWhole(width) || !isWhole(height))
		refuse(
			`The shape of a picture has whole numbers above 0, and ${width} to ${height} is none. Write it as { width: 3, height: 2 }`
		);
	if (leastWidth === undefined) return;
	const pixels = (leastWidth * leastWidth * height) / width;
	if (!isWhole(leastWidth) || pixels > MOST_PIXELS)
		refuse(
			`The smallest part of a picture has a whole number of pixels as its width and at most 16 megapixels, and leastWidth: ${leastWidth} is none`
		);
};

const checkUnshaped = (options: object) => {
	if ('shape' in options || 'leastWidth' in options)
		refuse(
			'Admin.Attachment takes no shape and no leastWidth, because it takes files that are no pictures. Write Admin.Picture for a picture that a person cuts'
		);
};

export const Attachment = ({
	accept = [],
	most,
	...others
}: {
	readonly accept?: readonly string[];
	readonly most: ByteSize.Input;
}): AttachmentField => {
	if (CHECKED) {
		checkTypes(accept);
		checkUnshaped(others);
	}
	return StoredFile.annotate({
		admin: { kind: 'file' },
		file: { accept, most: bytesOf(most) }
	}) as unknown as AttachmentField;
};

export const PICTURE_TYPES: readonly string[] = [
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'image/avif'
];

type Shaped =
	| { readonly shape: PictureShape; readonly leastWidth?: number }
	| { readonly shape?: undefined; readonly leastWidth?: undefined };

export const Picture = ({
	most,
	shape,
	leastWidth
}: { readonly most: ByteSize.Input } & Shaped): PictureField => {
	if (CHECKED && shape) checkShape(shape, leastWidth);
	return StoredFile.annotate({
		admin: { kind: 'file', as: 'picture' },
		file: {
			accept: PICTURE_TYPES,
			most: bytesOf(most),
			small: true,
			...(shape && { shape }),
			...(leastWidth !== undefined && { leastWidth })
		}
	}) as unknown as PictureField;
};

export const fileIn = (schema: Schema.Constraint | undefined) =>
	schema && present(schema.ast).annotations?.file;

export const isAccepted = ({ accept }: FileSetup, type: string) =>
	accept.length === 0 ||
	accept.some((each) => (each.endsWith('/*') ? type.startsWith(each.slice(0, -1)) : type === each));

export const fileNameIn = (value: unknown) =>
	(value as StoredFile | null | undefined)?.name ?? null;

export interface HeldFile {
	readonly field: string;
	readonly file: StoredFile;
}

export const fileFieldsOf = (
	fields: Schema.Struct.Fields
): ReadonlyArray<readonly [path: string, setup: FileSetup]> =>
	Object.entries(fields).flatMap(([field, schema]): ReturnType<typeof fileFieldsOf> => {
		const setup = fileIn(schema);
		if (setup) return [[field, setup]];
		const parts = partsIn(schema);
		return parts
			? fileFieldsOf(fieldsOfPart(parts)).map(([inner, each]) => [pathOf(field, inner), each])
			: [];
	});

export const pictureFieldsOf = (fields: Schema.Struct.Fields) =>
	fileFieldsOf(fields).flatMap(([field, { small }]) => (small ? [field] : []));

export const fileFieldFor = (
	{ fields }: { readonly fields: Schema.Struct.Fields },
	input: string,
	setup: FileSetup | undefined
) => {
	const held = fileFieldsOf(fields);
	const named = held.find(([field]) => field === input);
	const [[field] = [], ...others] = named ? [named] : held.filter(([, each]) => each === setup);
	return others.length === 0 ? field : undefined;
};

export const filesIn = (
	fields: Schema.Struct.Fields,
	values: Readonly<Record<string, unknown>>
): readonly HeldFile[] =>
	Object.entries(fields).flatMap(([field, schema]): readonly HeldFile[] => {
		const value = values[field];
		if (fileIn(schema)) return value ? [{ field, file: value as StoredFile }] : [];
		const parts = partsIn(schema);
		if (!parts) return [];
		return partsOf(value).flatMap((part) =>
			filesIn(fieldsOfPart(parts), part).map((held) => ({
				...held,
				field: pathOf(field, held.field)
			}))
		);
	});
