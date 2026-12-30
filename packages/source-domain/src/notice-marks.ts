import * as Schema from 'effect/Schema';
import type { DeskChange } from '#repo/core/internal';

const KEPT = 90 * 86_400_000;
const MOST_KEPT = 2000;

const NoticeMark = Schema.Struct({
	at: Schema.Number,
	as: Schema.Literals(['read', 'removed']),
	keys: Schema.Array(Schema.String)
});
export type NoticeMark = typeof NoticeMark.Type;
export const NoticeMarks = Schema.Array(NoticeMark);

type Marking = Extract<DeskChange, { readonly keys: readonly string[] }>;

const without = (
	marks: readonly NoticeMark[],
	isGone: (key: string, mark: NoticeMark) => boolean
) =>
	marks.flatMap((mark) => {
		const keys = mark.keys.filter((key) => !isGone(key, mark));
		return keys.length > 0 ? [{ ...mark, keys }] : [];
	});

export const markedBy = (
	held: readonly NoticeMark[],
	{ _tag, keys }: Marking,
	at: number
): readonly NoticeMark[] => {
	const as = _tag === 'ReadNotices' ? 'read' : 'removed';
	const isMarked = new Set(
		held.flatMap((mark) => (as === 'read' || mark.as === 'removed' ? mark.keys : []))
	);
	const fresh = new Set(keys.filter((key) => !isMarked.has(key)));
	if (fresh.size === 0) return held;
	const marks = [
		...without(held, (key, mark) => fresh.has(key) || mark.at <= at - KEPT),
		{ at, as, keys: [...fresh] } as const
	];
	let surplus = marks.reduce((sum, { keys }) => sum + keys.length, 0) - MOST_KEPT;
	return without(marks, () => surplus-- > 0);
};
