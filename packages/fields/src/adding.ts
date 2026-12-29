import * as Schema from 'effect/Schema';
import { UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { NEW } from '#repo/components/internal';
import { labelOfList, namesIn, withArticle } from '#repo/core/internal';
import type { ReadChoices } from './choices.ts';
import { draftOf } from './list.ts';
import { changed, kept, NewRecordsKept, type Layer } from './new-records.ts';
import { entriesIn, idsIn } from './relations.ts';
import type { Entered } from './type.ts';

const MOST_LAYERS = 3;

const Changed = { draft: Schema.String, label: Schema.optional(Schema.String) };

const AddingMessage = UiSchema.TaggedEnum({ Changed, Received: {}, Remedied: {} });
type AddingMessage = typeof AddingMessage.Type;

const AddingEvents = UiSchema.TaggedEnum({ Changed, Remedied: {} });

export type Draw = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => View.Content<Msg, ReadChoices>;

type Layers = readonly Layer[] | undefined;
type Place = Pick<Entered<never>, 'id' | 'form'>;

const lastAt = <K extends 'choice' | 'note'>(
	layers: Layers,
	{ id, form }: Place,
	key: K
): Layer[K] => layers?.findLast((each) => each.form === form && each.at === id && each[key])?.[key];

const noteAt = (layers: Layers, entered: Place & Pick<Entered<never>, 'draft'>) => {
	const note = lastAt(layers, entered, 'note');
	const { draft } = entered;
	return note && (draft === note.held || draft.includes(JSON.stringify(note.held)))
		? note.text
		: undefined;
};

const targetOf = ({ field, adds }: Pick<Entered<never>, 'field' | 'adds'>) =>
	adds?.panel.resources.find(({ schema }) => schema === field.relation);

const offerFor = (layers: Layers, entered: Pick<Entered<never>, 'field' | 'adds'>) => {
	const { create, noun } = targetOf(entered) ?? {};
	const open = layers?.filter(({ left }) => !left);
	if (!create?.saves || !noun || !open || open.length >= MOST_LAYERS - 1) return undefined;
	return entered.adds?.may(create.right)
		? { adds: `New ${noun.one}` }
		: { empty: `No matches. You can choose ${withArticle(noun.one)}, but not create one.` };
};

const Adding = Html.component({
	name: 'Adding',
	props: Schema.Struct({ entered: kept<Entered<unknown>>(), draw: kept<Draw>() }),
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
			const { id: at, form, resource, field, follows, draft } = $.props.entered;
			const { layers } = $.reads;
			const { label = '' } = change;
			const isMany = field.kind === 'relations';
			if (!idsIn(change.draft).includes(NEW)) return $.emit(AddingEvents.Changed(change));
			return $.send(
				NewRecordsKept,
				changed(layers?.length ?? 0, {
					form,
					at,
					resource,
					field: field.id,
					follows,
					draft,
					to: targetOf($.props.entered)?.resourceName ?? '',
					text: isMany ? (namesIn(label).get(NEW) ?? '') : label
				})
			);
		},
		Received: ($) => {
			const { entered } = $.props;
			const choice = lastAt($.reads.layers, entered, 'choice');
			if (!choice || choice === $.model.taken) return $.model;
			const { id, label } = choice;
			const next = $.set({ taken: choice });
			if (entered.field.kind !== 'relations')
				return next.emit(AddingEvents.Changed({ draft: id, label }));
			const held = entriesIn({ value: idsIn(entered.draft), label: entered.label });
			const all = [...held.filter((each) => each.id !== id), { id, name: label }];
			return next.emit(
				AddingEvents.Changed({
					draft: draftOf(all.map(({ id }) => id).sort()),
					label: labelOfList(all.map(({ id, name }) => [id, name]))
				})
			);
		},
		Remedied: ($) => $.emit(AddingEvents.Remedied())
	},
	view: (h) => {
		const { entered, draw } = h.props;
		const { layers } = h.reads;
		return draw<AddingMessage>(h, {
			...entered,
			adds: undefined,
			offer: offerFor(layers, entered),
			help: noteAt(layers, entered) ?? entered.help,
			remedy: entered.remedy && { ...entered.remedy, onPress: AddingMessage.Remedied() },
			onChange: (draft, label) => AddingMessage.Changed({ draft, label })
		});
	}
});

export const adding = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>, draw: Draw) =>
	Adding(h, {
		key: entered.field.id,
		props: { entered, draw },
		onEmit: {
			Changed: ({ draft, label }) => entered.onChange(draft, label),
			Remedied: () => entered.remedy?.onPress
		}
	});
