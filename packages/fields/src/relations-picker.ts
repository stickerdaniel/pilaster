import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Field, MultiCombobox, NEW } from '#repo/components/internal';
import { labelOfList, languageOf } from '#repo/core/internal';
import { Choice, isRefused, ReadAgain, ReadChoices } from './choices.ts';
import { draftOf } from './list.ts';
import { controlOf, Language, LockedInput, noneText, Offered } from './parts.ts';
import { entriesIn, idsIn } from './relations.ts';
import type { Entered } from './type.ts';

const Ids = Schema.Array(Schema.String);
const Taken = Schema.Struct({ form: Schema.String, choice: Choice });

const RelationsMessage = UiSchema.TaggedEnum({
	Opened: {},
	Typed: { text: Schema.String },
	Picked: { ids: Ids, known: Schema.Array(Choice), text: Schema.String }
});

const RelationsEvents = UiSchema.TaggedEnum({
	Opened: {},
	Picked: { ids: Ids, label: Schema.String }
});

const askedWith = (
	{
		resource,
		form,
		field,
		other
	}: {
		readonly resource: string;
		readonly form: string;
		readonly field: string;
		readonly other: string | undefined;
	},
	search: string
) => ({
	resource,
	form,
	field,
	follows: {},
	search,
	...(other !== undefined && { other })
});

const RelationsPicker = Html.component({
	name: 'RelationsPicker',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		title: Schema.String,
		other: Schema.UndefinedOr(Schema.String),
		languages: Schema.Array(Language),
		chosen: Schema.Array(Choice),
		most: Schema.UndefinedOr(Schema.Int),
		readonly: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		autofocus: Schema.Boolean,
		offer: Offered,
		because: Schema.optional(Schema.String)
	}),
	model: Schema.Struct({ term: Schema.String, taken: Schema.Array(Taken) }),
	message: RelationsMessage,
	events: RelationsEvents,
	restore: false,
	queries: {
		first: {
			query: ReadChoices,
			args: ({ props }) => askedWith(props, '')
		},
		found: {
			query: ReadChoices,
			debounce: '300 millis',
			args: ({ props, model: { term }, queries: { first } }) =>
				term !== '' && Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
					? askedWith(props, term)
					: undefined
		}
	}
}).make({
	init: () => ({ term: '', taken: [] }),
	update: {
		Opened: ($, opened) => $.emit(opened).run(ReadAgain.make({ asked: askedWith($.props, '') })),
		Typed: ($, { text }) => $.evolve({ term: () => text.trim() }),
		Picked: ($, { ids, known, text }) => {
			const chosen = known.filter(({ id }) => ids.includes(id));
			const label = labelOfList(chosen.map(({ id, label }) => [id, label]));
			const { form } = $.props;
			const now = $.props.chosen.map((choice) => ({ form, choice }));
			return $.evolve({ term: text.trim(), taken: (taken) => [...taken, ...now] }).emit(
				RelationsEvents.Picked({ ids: ids.toSorted(), label })
			);
		}
	},
	view: (h, { term, taken }) => {
		const { id, form, title, languages, chosen, most, ...control } = h.props;
		const first = Option.getOrUndefined(AsyncResult.value(h.queries.first));
		const asks = term !== '' && first?.complete === false;
		const answer = asks ? h.queries.found : h.queries.first;
		const settled = AsyncResult.isSuccess(answer) && !(asks && answer.waiting);
		const found = Option.getOrUndefined(AsyncResult.value(answer))?.entries ?? first?.entries ?? [];
		const own = taken.flatMap((each) => (each.form === form ? [each.choice] : []));
		const known = [...found, ...chosen, ...own].filter(
			({ id }, index, all) => all.findIndex((each) => each.id === id) === index
		);
		const isFull = most !== undefined && chosen.length >= most;
		const isChosen = (id: string) => chosen.some((each) => each.id === id);
		const refusalOf = ({ id, taken }: typeof Choice.Type) => {
			if (isChosen(id)) return undefined;
			return taken ? 'Linked already' : isFull ? `At most ${most}` : undefined;
		};
		const itemOf = (choice: typeof Choice.Type) => {
			const { id, label, detail } = choice;
			const refused = refusalOf(choice);
			return {
				value: id,
				label,
				lang: languageOf(languages, label)?.code,
				...(detail !== undefined && { detail }),
				...(refused !== undefined && { refused })
			};
		};
		return MultiCombobox(h, {
			key: 'choices',
			props: {
				id,
				label: title,
				placeholder: 'Choose...',
				empty: isRefused(answer)
					? 'You do not have the right to see these.'
					: AsyncResult.isFailure(answer)
						? 'Failed to load. Trying again.'
						: settled
							? noneText(h.props, first)
							: 'Loading...',
				items: [
					...(asks || !first ? found : known).map(itemOf),
					...(control.offer?.row && !isFull ? [control.offer.row(term, settled)] : [])
				],
				chosen: chosen.map(itemOf),
				filtered: asks && settled,
				readonly: control.readonly,
				invalid: control.invalid,
				describedBy: control.describedBy,
				autofocus: control.autofocus
			},
			onEmit: {
				Opened: () => RelationsMessage.Opened(),
				Typed: ({ text }) => RelationsMessage.Typed({ text }),
				Picked: ({ values, text }) =>
					RelationsMessage.Picked({
						ids: values,
						known: [...known, { id: NEW, label: term }],
						text
					}),
				Left: () => RelationsMessage.Typed({ text: '' })
			}
		});
	}
});

export const RelationsInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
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
};
