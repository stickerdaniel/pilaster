import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	NewRecordsKept,
	NewRecordsMessage,
	ReadChoices,
	Wanted,
	type Choices
} from '#repo/fields/internal';
import type { Desk } from './desk.ts';
import { formFallback } from './fallbacks.ts';
import type { AnyRow, Kit } from './kit.ts';
import { SavedChange } from './saved.ts';

const NewFormProps = Schema.Struct({
	...Wanted.fields,
	turn: Schema.Int,
	person: Schema.String
});
type NewFormProps = typeof NewFormProps.Type;

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });

const NewFormModel = Schema.Struct({
	ready: Schema.Boolean,
	open: Schema.Boolean,
	made: Schema.NullOr(Named),
	stays: Schema.Boolean,
	told: Schema.Boolean,
	left: Schema.Boolean,
	taken: Schema.NullOr(Schema.Struct({ ...Named.fields, field: Schema.String })),
	other: Schema.NullOr(Schema.Struct({ id: Schema.String, label: Schema.String }))
});
type NewFormModel = typeof NewFormModel.Type;

const NewFormMessage = UiSchema.TaggedEnum({
	Arrived: {},
	Read: {},
	Saved: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
	Taken: { field: Schema.String, id: Schema.String, text: Schema.String },
	Used: {},
	Closed: {},
	Settled: {}
});
type NewFormMessage = typeof NewFormMessage.Type;

const NewFormEvents = UiSchema.TaggedEnum({ Saved: { change: SavedChange } });

const TYPED = ['text', 'longText'];

const beginningOf = ({ create, resource, inputs }: Kit, text: string) => {
	const input =
		create &&
		text !== '' &&
		Object.values(inputs(create)).find(
			({ id, within, kind }) => (within?.of ?? id) === resource.title && TYPED.includes(kind)
		);
	return input ? { input: input.id, draft: text } : null;
};

type Sought = typeof Named.Type;
const soughtIn = ({ made, taken }: NewFormModel): Sought | null => made ?? taken;

const askedFor = (
	{ resource, form, field, follows, turn }: NewFormProps,
	{ id }: Sought,
	search: string
) => ({ resource, form: `${form} new ${turn} ${id}`, field, follows, search });

type Reading = AsyncResult.AsyncResult<Choices, unknown>;

const foundIn = (reads: readonly Reading[], id: string) => {
	for (const read of reads) {
		if (AsyncResult.isFailure(read)) return 'unread';
		if (!AsyncResult.isSuccess(read) || read.waiting) return 'reading';
		const choice = read.value.entries.find((each) => each.id === id);
		if (choice) return choice;
		if (read.value.complete) return 'hidden';
	}
	return 'hidden';
};

export const newFormOf = (desks: ReadonlyMap<string, Desk>) =>
	Html.component({
		name: 'NewForm',
		props: NewFormProps,
		model: NewFormModel,
		message: NewFormMessage,
		events: NewFormEvents,
		restore: false,
		queries: {
			first: {
				query: ReadChoices,
				args: ({ props, model }) => {
					const sought = soughtIn(model);
					return sought ? askedFor(props, sought, '') : undefined;
				},
				onChange: () => NewFormMessage.Read()
			},
			second: {
				query: ReadChoices,
				args: ({ props, model, queries: { first } }) => {
					const sought = soughtIn(model);
					return sought && Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
						? askedFor(props, sought, sought.name)
						: undefined;
				},
				onChange: () => NewFormMessage.Read()
			}
		}
	}).make({
		init: () => ({
			ready: false,
			open: true,
			made: null,
			stays: false,
			told: false,
			left: false,
			taken: null,
			other: null
		}),
		update: {
			Arrived: ($) => $.evolve({ ready: () => true }),
			Read: ($) => {
				const { model, queries } = $;
				const { turn } = $.props;
				const { made, taken, told } = model;
				const sought = soughtIn(model);
				if (!sought || told) return model;
				const found = foundIn([queries.first, queries.second], sought.id);
				if (found === 'reading') return model;
				if (!made)
					return $.set({
						...model,
						other: typeof found === 'string' || !taken ? null : { id: found.id, label: found.label }
					});
				const next = $.set({ ...model, told: true, open: model.open && model.stays }).send(
					NewRecordsKept,
					found === 'hidden'
						? NewRecordsMessage.StayedHidden({ turn })
						: NewRecordsMessage.Chose({
								turn,
								choice: found === 'unread' ? { id: made.id, label: made.name } : found,
								created: true
							})
				);
				return model.left ? next.send(NewRecordsKept, NewRecordsMessage.Left({ turn })) : next;
			},
			Saved: ($, { change, stays }) => {
				if (!change) return $.evolve({ open: () => false });
				const kit = desks.get($.props.to)?.pages().kit;
				const { id, record, labels } = change;
				const row = { record: { ...record, id }, labels } as unknown as AnyRow;
				const name = kit?.titleOf(row, $.props.person) ?? id;
				return $.set({ ...$.model, made: { id, name }, stays }).emit(
					NewFormEvents.Saved({ change })
				);
			},
			Taken: ($, { field, id, text }) =>
				$.set({ ...$.model, taken: { field, id, name: text }, other: null }),
			Used: ($) => {
				const { other } = $.model;
				const { turn } = $.props;
				return other
					? $.set({ ...$.model, told: true, open: false }).send(
							NewRecordsKept,
							NewRecordsMessage.Chose({ turn, choice: other, created: false })
						)
					: $.model;
			},
			Closed: ($) => $.evolve({ open: () => false }),
			Settled: ($) => {
				const { made, told } = $.model;
				return made && !told
					? $.evolve({ left: () => true })
					: $.send(NewRecordsKept, NewRecordsMessage.Left({ turn: $.props.turn }));
			}
		},
		subscriptions: ({ props: { to } }) => [
			Subscription.make('arrive', to, () =>
				Stream.fromEffect(
					Effect.promise(async () => {
						await desks
							.get(to)
							?.pages()
							.comeNear()
							.catch(() => undefined);
					}).pipe(Effect.as(NewFormMessage.Arrived()))
				)
			)
		],
		view: (h, { ready, open, taken, other }) => {
			const { to, turn, person, text } = h.props;
			const pages = desks.get(to)?.pages();
			const create = pages?.kit.create;
			if (!ready || !pages || !create) return h.el('template');
			return pages.formFor(create)(h, {
				key: 'form',
				props: {
					open,
					turn,
					tries: 0,
					action: create.actionName,
					row: null,
					many: null,
					who: null,
					docks: false,
					person,
					given: {},
					nested: {
						begins: beginningOf(pages.kit, text),
						exists: taken && other && { field: taken.field, label: other.label }
					}
				},
				onEmit: {
					Placed: () => undefined,
					Typed: () => undefined,
					Saved: (saved) => NewFormMessage.Saved(saved),
					Started: () => undefined,
					Unanswered: () => undefined,
					Taken: (refused) => NewFormMessage.Taken(refused),
					Used: () => NewFormMessage.Used(),
					Closed: () => NewFormMessage.Closed(),
					Released: () => undefined,
					Settled: () => NewFormMessage.Settled()
				},
				fallback: ({ _tag }) => formFallback(h, _tag === 'Failure')
			});
		}
	});
