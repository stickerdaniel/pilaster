import { ClippedText, Field } from '#repo/components/internal';
import { inOrder, languageOf, namesIn } from '#repo/core/internal';
import { draftOf, listType, type List } from './list.ts';
import { Chips, controlOf, LockedInput, TextSkeleton } from './parts.ts';
import { RelationsPicker } from './relations-picker.ts';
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
	input: (h, entered) => {
		if (entered.readOnly) return LockedInput(h, entered);
		const {
			field,
			id,
			draft,
			label,
			languages,
			resource,
			form,
			other,
			busy,
			autofocus,
			onChange,
			onOpen
		} = entered;
		const { options, invalid, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			RelationsPicker(h, {
				key: field.id,
				props: {
					id,
					resource,
					form,
					field: field.id,
					title: field.title,
					other,
					languages,
					chosen: entriesIn({ value: idsIn(draft), label }).map(({ id, name }) => ({
						id,
						label: name
					})),
					most: field.most,
					readonly: busy,
					invalid,
					describedBy,
					autofocus,
					offer: entered.offer,
					because: field.because
				},
				onEmit: {
					Opened: () => onOpen?.(),
					Picked: ({ ids, label }) => onChange(draftOf(ids), label)
				}
			})
		);
	},
	draft: (value) => draftOf([...value].sort()),
	parse: (draft, { nullable }) => (draft === '' && nullable ? undefined : idsIn(draft))
};
