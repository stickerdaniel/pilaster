import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Autocomplete,
	ComboboxPopup,
	Input,
	ListSide,
	PassEscapeOn,
	ROW
} from '#repo/components/internal';
import { ReadChoices, type Choices } from './choices.ts';

let caret: { readonly id: string; readonly from: number; readonly to: number } | undefined;

export const keepCaret = () => {
	if (typeof HTMLInputElement === 'undefined') return;
	const input = document.activeElement;
	if (!(input instanceof HTMLInputElement) || !('offers' in input.dataset)) return;
	const { id, value, selectionStart, selectionEnd } = input;
	caret = { id, from: selectionStart ?? value.length, to: selectionEnd ?? value.length };
	input.addEventListener('focusout', (event) => event.stopPropagation(), { once: true });
};

const TakeCaret = Mount.make('TakeCaret', { beforeCommit: true }, (box: HTMLElement) =>
	Effect.sync(() => {
		const input = box.querySelector('input');
		if (!input || !caret || caret.id !== input.id) return Component.noop;
		input.focus({ preventScroll: true });
		input.setSelectionRange(caret.from, caret.to);
		caret = undefined;
		return Component.noop;
	})
);

const HearWord = Mount.makeStream('HearWord', {}, (input: HTMLElement) =>
	Stream.fromEventListener(input, 'compositionstart')
);

const EndWord = Command.make('EndWord', { args: { id: Schema.String } }, ({ id }) =>
	Effect.sync(() => {
		document
			.getElementById(id)
			?.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
	})
);

const WordMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String, composing: Schema.Boolean },
	Picked: { text: Schema.String },
	Asked: {},
	Entered: {},
	Began: {},
	Given: {},
	Left: {},
	Closed: {},
	PressedEscape: {}
});

const WordEvents = UiSchema.TaggedEnum({ Changed: { text: Schema.String } });

const WordModel = Schema.Struct({
	focused: Schema.Boolean,
	composing: Schema.Boolean,
	term: Schema.String,
	before: Schema.Array(Schema.String)
});

const folded = (text: string) => text.toLowerCase();

const wordsFor = (
	{ term }: typeof WordModel.Type,
	draft: string,
	used: AsyncResult.AsyncResult<Choices, unknown>
) =>
	term === ''
		? []
		: Option.match(AsyncResult.value(used), {
				onNone: () => [],
				onSome: ({ entries }) =>
					entries
						.map(({ label }) => label)
						.filter((word) => word !== draft.trim() && folded(word).includes(folded(term)))
			});

const closed = ({
	model,
	props: { draft },
	queries: { used }
}: {
	readonly model: typeof WordModel.Type;
	readonly props: { readonly draft: string };
	readonly queries: { readonly used: AsyncResult.AsyncResult<Choices, unknown> };
}) => (model.term === '' ? model : { ...model, term: '', before: wordsFor(model, draft, used) });

const countOf = (words: readonly string[]) =>
	words.length === 0 ? '' : `${words.length} ${words.length === 1 ? 'suggestion' : 'suggestions'}`;

export const UsedWords = Html.component({
	name: 'UsedWords',
	props: Schema.Struct({
		id: Schema.String,
		resource: Schema.String,
		form: Schema.String,
		field: Schema.String,
		title: Schema.String,
		draft: Schema.String,
		busy: Schema.Boolean,
		autofocus: Schema.Boolean,
		side: ListSide,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String),
		placeholder: Schema.UndefinedOr(Schema.String)
	}),
	model: WordModel,
	message: WordMessage,
	events: WordEvents,
	restore: false,
	queries: {
		used: {
			query: ReadChoices,
			debounce: '300 millis',
			args: ({ props: { resource, form, field }, model: { term } }) =>
				term === '' ? undefined : { resource, form, field, search: term }
		}
	}
}).make({
	init: () => ({ focused: false, composing: false, term: '', before: [] }),
	onPropsChange: ({ draft, busy }, previous) =>
		draft !== previous.draft || busy !== previous.busy ? WordMessage.Given() : undefined,
	update: {
		Typed: ($, { text, composing }) => {
			const { focused, term } = $.model;
			const asks = text === $.props.draft ? term : text.trim();
			return $.evolve({ composing, term: focused ? asks : '' }).emit(WordEvents.Changed({ text }));
		},
		Picked: ($, { text }) =>
			$.model.composing
				? $.evolve({ composing: false }).run(
						EndWord.make({ id: $.props.id }).pipe(Command.map(() => WordMessage.Picked({ text })))
					)
				: $.set(closed($)).emit(WordEvents.Changed({ text })),
		Asked: ($) => $.evolve({ term: $.props.draft.trim() }),
		Entered: ($) => $.evolve({ focused: true }),
		Began: ($) => $.evolve({ composing: true }),
		Given: ($) => {
			const { draft, busy } = $.props;
			return busy || draft.trim() !== $.model.term ? closed($) : $.model;
		},
		Left: ($) => ({
			...(wordsFor($.model, $.props.draft, $.queries.used).length > 0 ? $.model : closed($)),
			focused: false
		}),
		Closed: closed,
		PressedEscape: ($) => $.run(PassEscapeOn.make().pipe(Command.asNoop))
	},
	view: (h, model) => {
		const { id, title, draft, busy, autofocus, side, invalid, describedBy, placeholder } = h.props;
		const words = wordsFor(model, draft, h.queries.used);
		const items = (model.term === '' ? model.before : words).map((word) => ({
			value: word,
			label: word
		}));
		return Autocomplete(h, {
			key: 'words',
			props: {
				id,
				open: words.length > 0,
				value: draft,
				items,
				filteredItems: items,
				readOnly: busy,
				side,
				align: 'start',
				sideOffset: 4
			},
			onEmit: {
				RequestedOpen: ({ reason }) =>
					reason === 'list-navigation' ? WordMessage.Asked() : undefined,
				RequestedClose: () => WordMessage.Closed(),
				Updated: ({ value, reason }) => {
					if (reason === 'escape-key') return WordMessage.PressedEscape();
					return reason === 'item-press'
						? WordMessage.Picked({ text: value })
						: WordMessage.Typed({ text: value, composing: false });
				},
				Highlighted: () => undefined,
				Settled: () => undefined
			},
			view: (parts) =>
				h.div
					.class('contents')
					.onMount(TakeCaret())
					.children(
						parts
							.input(
								Input(h, { class: draft === '' ? 'text-muted-foreground' : '', props: {} })
									.onMount(HearWord().pipe(Mount.map(() => WordMessage.Began())))
									.on('focus', WordMessage.Entered())
									.on('blur', WordMessage.Left())
									.on('input', ({ composing, value }) =>
										composing ? WordMessage.Typed({ text: value, composing }) : undefined
									)
							)
							.attrs({
								type: 'text',
								placeholder,
								autofocus: autofocus ? '' : undefined,
								'aria-invalid': invalid ? 'true' : undefined,
								'aria-describedby': describedBy,
								autocapitalize: undefined,
								autocorrect: undefined,
								spellcheck: undefined
							}),
						parts.status(h.div.class('sr-only')).children(countOf(words)),
						ComboboxPopup(
							h,
							parts,
							{ label: `Suggestions for ${title}`, empty: '' },
							null,
							parts.items.map(({ value, label }) =>
								parts
									.item({ element: h.div.class(ROW), value })
									.attr('data-slot', 'combobox-item')
									.children(h.span.class('truncate').children(label))
							)
						)
					)
		});
	}
});
