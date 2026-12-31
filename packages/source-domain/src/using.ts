import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import {
	fieldOf,
	followedIn,
	isEmptyAt,
	leadingTo,
	partsChange,
	partsHeldIn,
	partsIn,
	unusedIn,
	useIn,
	useProblemsIn,
	type RecordSchema,
	type Unfit
} from '#repo/core/internal';
import type { Turned } from './guard.ts';
import { closedAmong, type AnyRecord, type AnySighted } from './sight.ts';

type Values = Readonly<Record<string, unknown>>;

interface Used extends Turned {
	readonly record: AnyRecord;
	readonly emptied: readonly string[];
	readonly claimed: Values;
	readonly unfit: readonly Unfit[];
	readonly lost: readonly Unfit[];
	readonly causeOf: (field: string) => readonly string[];
}

export const usesWith = ({
	guarded,
	shown
}: {
	readonly guarded: AnySighted;
	readonly shown: RecordSchema;
}) => {
	const ruled = Object.keys(useIn(shown).when);
	const causeIn = (field: string, moved: readonly string[]) => leadingTo(shown, field, moved);

	const lossOf =
		(moved: readonly string[]) =>
		(field: string): Unfit => {
			const { title } = fieldOf(field, shown.fields[field] ?? Schema.Never);
			const at = causeIn(field, moved);
			const text = `This would empty ${title}, and you may not change it.`;
			return { at, text, reads: [...at, field] };
		};

	return (
		person: unknown,
		asked: AnyRecord,
		stored: AnyRecord | null,
		sent: readonly string[]
	): Used => {
		const record = followedIn(shown, asked, stored) as AnyRecord;
		const unfit = useProblemsIn(shown, asked, stored, sent);
		if (!stored)
			return {
				record,
				unfit,
				emptied: [],
				claimed: {},
				lost: [],
				opened: [],
				left: [],
				causeOf: () => []
			};
		const isSame = (field: string, values: AnyRecord) => Equal.equals(values[field], stored[field]);
		const moved = sent.filter((field) => !isSame(field, asked));
		const emptied = ruled.filter((field) => !sent.includes(field) && !isSame(field, record));
		const isClosed = (field: string) =>
			closedAmong(guarded, [field], person, () => stored) !== undefined;
		const [before, after] = [unusedIn(shown, stored), unusedIn(shown, record)];
		return {
			record,
			unfit,
			emptied,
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
				(field) => after.has(field) && !before.has(field) && isEmptyAt(shown, field, asked[field])
			),
			causeOf: (field) => causeIn(field, moved)
		};
	};
};
