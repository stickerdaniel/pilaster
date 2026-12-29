import { ClippedText } from '#repo/components/internal';
import { inOrder, languageOf, namesIn } from '#repo/core/internal';
import { inputWith, preload } from './late.ts';
import { draftOf, listType, type List } from './list.ts';
import { Chips, LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType, Shown } from './type.ts';

export const idsIn = (draft: string): List => {
	if (draft === '') return [];
	return draft.startsWith('[') ? JSON.parse(draft) : [draft];
};

export const entriesIn = ({
	value,
	label
}: {
	readonly value: List | string;
	readonly label: string;
}) => {
	const names = namesIn(label);
	const ids = [value].flat();
	const alone = names.size === 0 && ids.length === 1 && label !== '' ? label : undefined;
	return ids
		.map((id) => ({ id, name: names.get(id) ?? alone ?? id }))
		.sort((a, b) => inOrder(a.name, b.name));
};

const textOf = (shown: Pick<Shown<List>, 'value' | 'label'>) =>
	entriesIn(shown)
		.map(({ name }) => name)
		.join(', ');

export const relations: FieldType<List> = {
	...listType((_, list) => list),
	text: textOf,
	skeleton: TextSkeleton,
	cell: (h, shown) => ClippedText(h, textOf(shown)),
	display: (h, shown) =>
		Chips(
			h,
			entriesIn(shown).map(({ id, name }) => ({
				id,
				name,
				lang: languageOf(shown.languages, name)?.code,
				href: shown.hrefOf?.(id),
				archived: shown.isArchived?.(id)
			})),
			shown.target
		),
	input: (h, entered) =>
		inputWith(
			h,
			entered,
			(late) => late.relations(h, entered),
			(entered) => LockedInput(h, entered)
		),
	preload,
	draft: (value) => draftOf([...value].sort()),
	parse: (draft, { nullable }) => (draft === '' && nullable ? undefined : idsIn(draft))
};
