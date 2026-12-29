import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { labelOfList, namesIn, pathOf, withArticle } from '#repo/core/internal';
import type { AnyBoundField, Entry } from '#repo/fields/internal';
import { NEW } from '#repo/components/internal';
import type { Kit } from './kit.ts';
import { changed, isOpen, kept, NewRecordsKept, type Layer } from './new-records.ts';

const MOST_LAYERS = 3;

const Changed = { draft: Schema.String, label: Schema.optional(Schema.String) };

const AddingMessage = UiSchema.TaggedEnum({
	Changed,
	Received: {},
	Remedied: {}
});

const AddingEvents = UiSchema.TaggedEnum({ Changed, Remedied: {} });

type Layers = readonly Layer[] | undefined;
type Place = Pick<Entry<never>, 'id' | 'form'>;

const lastAt = <K extends 'choice' | 'note'>(
	layers: Layers,
	{ id, form }: Place,
	key: K
): Layer[K] => layers?.findLast((each) => each.form === form && each.at === id && each[key])?.[key];

const noteAt = (layers: Layers, place: Place, draft: string) => {
	const note = lastAt(layers, place, 'note');
	return note && (draft === note.held || draft.includes(JSON.stringify(note.held)))
		? note.text
		: undefined;
};

const idsIn = (field: AnyBoundField, draft = '') => (field.parse(draft) ?? []) as readonly string[];

export const Adding = Html.component({
	name: 'Adding',
	props: Schema.Struct({
		kit: kept<Kit>(),
		field: kept<AnyBoundField>(),
		person: Schema.String,
		entry: kept<Entry<unknown>>()
	}),
	model: Schema.Struct({ taken: kept<Layer['choice']>() }),
	message: AddingMessage,
	events: AddingEvents,
	reads: {
		layers: { provider: NewRecordsKept, optional: true, onChange: () => AddingMessage.Received() }
	},
	restore: false
}).make({
	init: () => ({ taken: undefined }),
	update: {
		Changed: ($, change) => {
			const { kit, field, entry } = $.props;
			const { draft, label = '' } = change;
			const isMany = field.kind === 'relations';
			const isAsked = isMany ? idsIn(field, draft).includes(NEW) : draft === NEW;
			if (!isAsked) return $.emit(AddingEvents.Changed(change));
			const { id: at, form = '', drafts, list } = entry;
			const { layers } = $.reads;
			return $.send(
				NewRecordsKept,
				changed(layers?.length ?? 0, {
					form,
					at,
					resource: kit.resource.resourceName,
					field: list === undefined ? field.id : pathOf(list, field.id),
					follows: field.followed(drafts).follows,
					draft: drafts[field.id] ?? '',
					to: kit.targetOf(field)?.resourceName ?? '',
					text: isMany ? (namesIn(label).get(NEW) ?? '') : label
				})
			);
		},
		Received: ($) => {
			const { field, entry } = $.props;
			const choice = lastAt($.reads.layers, entry, 'choice');
			if (!choice || choice === $.model.taken) return $.model;
			const { id, label } = choice;
			const next = $.set({ taken: choice });
			if (field.kind !== 'relations') return next.emit(AddingEvents.Changed({ draft: id, label }));
			const names = new Map([...namesIn(entry.label ?? ''), [id, label]]);
			const ids = [...new Set([...idsIn(field, entry.drafts[field.id]), id])].sort();
			return next.emit(
				AddingEvents.Changed({
					draft: field.draft(ids as never),
					label: labelOfList(ids.map((each) => [each, names.get(each) ?? each]))
				})
			);
		},
		Remedied: ($) => $.emit(AddingEvents.Remedied())
	},
	view: (h) => {
		const { kit, field, person, entry } = h.props;
		const { layers } = h.reads;
		const { create, noun } = kit.targetOf(field) ?? {};
		const isOffered =
			create?.saves && noun && layers && layers.filter(isOpen).length < MOST_LAYERS - 1;
		return field.input(h, {
			...entry,
			help: noteAt(layers, entry, entry.drafts[field.id] ?? '') ?? entry.help,
			adds: isOffered
				? kit.holds(person)(create.right)
					? { adds: `New ${noun.one}` }
					: { empty: `No matches. You can choose ${withArticle(noun.one)}, but not create one.` }
				: undefined,
			remedy: entry.remedy && { ...entry.remedy, onPress: AddingMessage.Remedied() },
			onChange: (draft, label) => AddingMessage.Changed({ draft, label })
		});
	}
});
