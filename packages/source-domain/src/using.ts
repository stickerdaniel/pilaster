import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import {
	fieldOf,
	copiedFrom,
	emptyValueOf,
	passedIn,
	type CopyOf,
	isUnusedValue,
	leadingTo,
	ownerOf,
	partsChange,
	partsHeldIn,
	partsIn,
	unusedIn,
	unusedWordsOf,
	useIn,
	useProblemsIn,
	type RecordSchema,
	type Unfit
} from '#repo/core/internal';
import type { Turned } from './guard.ts';
import { closedAmong, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

export interface Sources {
	readonly brought: (reference: string, id: string) => Values | null | undefined;
	readonly named: readonly string[];
}

interface Used extends Turned {
	readonly record: AnyRecord;
	readonly followed: readonly string[];
	readonly unused: ReadonlySet<string>;
	readonly claimed: Values;
	readonly unfit: readonly Unfit[];
	readonly lost: readonly Unfit[];
	readonly unread: readonly string[];
	readonly causeOf: (field: string) => readonly string[];
	readonly sendersOf: (path: string) => readonly string[];
}

export const usesWith = ({
	guarded,
	shown
}: {
	readonly guarded: AnySighted;
	readonly shown: RecordSchema;
}) => {
	const ruled = Object.keys(useIn(shown).when);
	const copies = Object.keys(useIn(shown).derives);
	const causeIn = (field: string, moved: readonly string[]) => leadingTo(shown, field, moved);

	const sendersIn = (moved: readonly string[]) => (path: string) => {
		const owner = ownerOf(shown.fields, path);
		return copies.includes(owner) ? causeIn(owner, moved) : [path];
	};
	const titleOf = (field: string) => fieldOf(field, shown.fields[field] ?? Schema.Never).title;
	const referenceOf = (field: string) => copiedFrom(shown, field)?.[0] ?? '';
	const copying = (stored: AnyRecord | null, { brought, named }: Sources) => {
		const read = new Set<string>();
		const copyOf: CopyOf = (field, finished) => {
			const [reference, other] = copiedFrom(shown, field) ?? ['', ''];
			const [id, held] = [finished[reference], (stored as Values | null)?.[field]];
			const isMoved = stored === null || !Equal.equals(id, (stored as Values)[reference]);
			if (!isMoved && !(held === null && named.includes(reference))) return held;
			const state = typeof id === 'string' && id !== '' && brought(reference, id);
			if (state !== false) read.add(field);
			return state ? state[other] : emptyValueOf(shown.fields[field] ?? Schema.Never);
		};
		return { read, copyOf };
	};
	const takes = (field: string, value: unknown) =>
		Schema.is(Schema.toType(shown.fields[field] ?? Schema.Never))(value);

	const misfitOf = (field: string): Unfit => {
		const reference = referenceOf(field);
		const text = `${titleOf(field)} does not take the value of this ${titleOf(reference)}. Choose another one.`;
		return { at: [reference], text, reads: [reference, field] };
	};

	const lossOf =
		(moved: readonly string[]) =>
		(field: string): Unfit => {
			const title = titleOf(field);
			const at = causeIn(field, moved);
			const words = unusedWordsOf(shown, field);
			const change = words === undefined ? `empty ${title}` : `set ${title} to ${words}`;
			const text = `This would ${change}, and you may not change it.`;
			return { at, text, reads: [...at, field] };
		};

	return (
		person: unknown,
		asked: AnyRecord,
		stored: AnyRecord | null,
		sent: readonly string[],
		sources: Sources
	): Used => {
		const { read, copyOf } = copying(stored, sources);
		const { finished } = passedIn(shown, asked, stored, copyOf);
		const record = finished as AnyRecord;
		const stateFor = (field: string) => {
			const reference = referenceOf(field);
			return sources.brought(reference, String(record[reference]));
		};
		const unread = [...read].filter((field) => stateFor(field) === undefined);
		const misfits = [...read].filter((field) => stateFor(field) && !takes(field, record[field]));
		const unfit = [...misfits.map(misfitOf), ...useProblemsIn(shown, asked, stored, sent, copyOf)];
		const after = unusedIn(shown, record);
		if (!stored)
			return {
				record,
				unfit,
				unused: after,
				followed: [],
				claimed: {},
				lost: [],
				opened: [],
				left: [],
				unread,
				causeOf: (field) => causeIn(field, sent),
				sendersOf: sendersIn(sent)
			};
		const isSame = (field: string, values: AnyRecord) => Equal.equals(values[field], stored[field]);
		const again = [...read].map(referenceOf);
		const moved = sent.filter((field) => !isSame(field, asked) || again.includes(field));
		const written = copies.filter((field) => !isSame(field, record));
		const emptied = ruled.filter((field) => !sent.includes(field) && !isSame(field, record));
		const isClosed = (field: string) =>
			closedAmong(guarded, [field], person, () => stored) !== undefined;
		const before = unusedIn(shown, stored);
		return {
			record,
			unfit,
			unused: after,
			followed: [...emptied, ...written],
			unread,
			claimed: Object.fromEntries(
				emptied
					.filter((field) => !isClosed(field))
					.map((field) => [
						field,
						partsIn(shown.fields[field])
							? partsChange(partsHeldIn(stored[field]), [])
							: record[field]
					])
			),
			lost: emptied.filter(isClosed).map(lossOf(moved)),
			opened: ruled.filter((field) => before.has(field) && !after.has(field)),
			left: ruled.filter(
				(field) =>
					after.has(field) && !before.has(field) && isUnusedValue(shown, field, asked[field])
			),
			causeOf: (field) => causeIn(field, moved),
			sendersOf: sendersIn(moved)
		};
	};
};
