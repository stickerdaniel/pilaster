import * as ByteSize from 'effect/ByteSize';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { fileFieldsOf, filesIn, isAccepted, type FileSetup } from '#repo/core/internal';
import type { Attaching, HeldFile } from '../attaching.ts';
import type { Actor } from '../flat.ts';
import { FileRefused } from '../refusals.ts';
import type { AnyRecord, AnySighted } from '../sight.ts';
import { folderOf, isKey, isType, smallOf } from './store.ts';

export interface Announced {
	readonly id: string;
	readonly field: string;
	readonly type: string;
	readonly size: number;
	readonly small?: number;
}

const DAY = 24 * 3_600_000;
const LARGEST_SMALL = 200_000;
const UNKNOWN = 'Upload this file again. The record does not know it.';

const sizeText = (bytes: number) =>
	ByteSize.format(ByteSize.bytes(bytes), { system: 'decimal', precision: 1 });

type Known = Pick<HeldFile, 'field' | 'key' | 'type' | 'size'>;

const isSame = (one: Known, other: Known) =>
	one.field === other.field &&
	one.key === other.key &&
	one.type === other.type &&
	one.size === other.size;

export const unfitFile = (
	setup: FileSetup,
	{ type, size }: Pick<Known, 'type' | 'size'>
): string | undefined => {
	if (!isType(type) || !isAccepted(setup, type))
		return setup.accept.length > 0
			? `This field takes ${setup.accept.join(', ')}.`
			: 'This file has no type that a storage knows, such as application/pdf.';
	return size > setup.most
		? `This field takes a file of up to ${sizeText(setup.most)}.`
		: undefined;
};

export const unfitSmall = (size: number | undefined) =>
	size === undefined || size > LARGEST_SMALL
		? `This field takes a picture with a small copy of up to ${sizeText(LARGEST_SMALL)}.`
		: undefined;

export const filingOf = ({
	name,
	guarded: {
		schema: { fields }
	},
	events: { FileRequested, FilesReleased }
}: {
	readonly name: string;
	readonly guarded: AnySighted;
	readonly events: Attaching;
}) => {
	const setups = new Map(fileFieldsOf(fields));

	const refusalOf = ({ id, field, type, size, small }: Announced, key: string) => {
		const setup = setups.get(field);
		if (!setup) return 'This field takes no file.';
		const text = unfitFile(setup, { type, size });
		if (text !== undefined) return text;
		if (!setup.small && small !== undefined) return 'This field takes no small copy.';
		const tooLarge = setup.small ? unfitSmall(small) : undefined;
		if (tooLarge !== undefined) return tooLarge;
		return isKey(setup.small ? smallOf(key) : key)
			? undefined
			: `The id ${id.slice(0, 40)}... is too long for a file.`;
	};

	return {
		request: (person: Actor, asked: Announced) => {
			const { id, field, type, size, small } = asked;
			const key = `${folderOf(name, id)}/${crypto.randomUUID()}`;
			const text = refusalOf(asked, key);
			if (text !== undefined) return Effect.fail(new FileRefused({ field, text }));
			const by = { id: person.id, name: person.name };
			const file = { key, field, type, size, ...(small !== undefined && { small }) };
			return Effect.succeed([new FileRequested({ id, ...file, by })]);
		},
		check: (known: readonly HeldFile[], record: AnyRecord, stored: AnyRecord = { id: '' }) => {
			const namedIn = (among: AnyRecord): readonly Known[] =>
				filesIn(fields, among).map(({ field, file }) => ({ ...file, field }));
			const held = [...known, ...namedIn(stored)];
			const stray = namedIn(record).find((file) => !held.some((each) => isSame(each, file)));
			return stray
				? Effect.fail(new FileRefused({ field: stray.field, text: UNKNOWN }))
				: Effect.void;
		},
		sweep: (id: string, files: readonly HeldFile[]) =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				const folder = `${folderOf(name, id)}/`;
				const keys = files.flatMap(({ key, field, unnamedSince }) =>
					unnamedSince !== null &&
					now - unnamedSince >= DAY &&
					setups.has(field) &&
					key.startsWith(folder)
						? [key]
						: []
				);
				return keys.length > 0 ? [new FilesReleased({ id, keys })] : [];
			})
	};
};
