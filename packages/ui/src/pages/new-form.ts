import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { ReadChoices, type Choices } from '#repo/fields/internal';
import { waiting, type Layer, type Outcome } from './adding.ts';
import type { AnyRow, Kit } from './kit.ts';
import { SavedChange, type News } from './saved.ts';

const kept = <A>() => Schema.Unknown as unknown as Schema.Codec<A, unknown>;
const News = kept<News>();

const NewFormProps = Schema.Struct({
	layer: kept<Layer>(),
	depth: Schema.Int,
	person: Schema.String
});
type NewFormProps = typeof NewFormProps.Type;

const Named = Schema.Struct({ id: Schema.String, label: Schema.String });

const NewFormModel = Schema.Struct({
	ready: Schema.Boolean,
	open: Schema.Boolean,
	pressed: Schema.Boolean,
	made: Schema.NullOr(Named),
	stays: Schema.Boolean,
	told: Schema.Boolean,
	left: Schema.Boolean,
	taken: Schema.NullOr(Schema.Struct({ ...Named.fields, field: Schema.String })),
	other: Schema.NullOr(Named)
});
type NewFormModel = typeof NewFormModel.Type;

const NewFormMessage = UiSchema.TaggedEnum({
	Arrived: {},
	Repeated: {},
	LetGo: {},
	Read: { late: Schema.Boolean },
	Saved: { change: Schema.NullOr(SavedChange), stays: Schema.Boolean },
	Told: { news: News },
	Closed: {},
	Waited: { outcome: kept<Outcome>() },
	Settled: {}
});
type NewFormMessage = typeof NewFormMessage.Type;

const NewFormEvents = UiSchema.TaggedEnum({
	Chose: { choice: Named, closed: Schema.Boolean },
	Ended: { outcome: kept<Outcome>() },
	Told: { news: News }
});

const TYPED = ['text', 'longText'];
const CLOSED: Outcome = { closed: true };

const beginningOf = ({ create, resource, inputs }: Kit, text: string) => {
	const input =
		create &&
		text !== '' &&
		Object.values(inputs(create)).find(
			({ id, within, kind }) => (within?.of ?? id) === resource.title && TYPED.includes(kind)
		);
	return input ? { input: input.id, draft: text, label: '' } : null;
};

const takenBy = (rejection: unknown, { id = '' }: Readonly<Record<string, string>>) => {
	const refused = rejection as {
		readonly _tag: string;
		readonly field: string;
		readonly id: string;
	};
	if (refused._tag === 'RecordTaken') return { field: refused.field, id: refused.id };
	return refused._tag === 'RecordExists' && id !== '' ? { field: 'id', id } : null;
};

type Sought = typeof Named.Type;
const soughtIn = ({ made, taken }: NewFormModel): Sought | null => made ?? taken;

const askedFor = ({ layer: { asks } }: NewFormProps, { id }: Sought, search: string) => ({
	...asks,
	form: `${asks.form} new ${id}`,
	search
});

type Reading = AsyncResult.AsyncResult<Choices, unknown>;

const foundIn = (first: Reading, second: Reading, id: string) => {
	let most = 0;
	for (const read of [first, second]) {
		if (AsyncResult.isFailure(read)) return 'unread';
		if (!AsyncResult.isSuccess(read) || read.waiting) return 'reading';
		const { entries, complete } = read.value;
		const choice = entries.find((each) => each.id === id);
		if (choice) return choice;
		if (complete || entries.length < most) return 'hidden';
		most = entries.length;
	}
	return 'unread';
};

export const NewForm = Html.component({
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
			onChange: () => NewFormMessage.Read({ late: false })
		},
		second: {
			query: ReadChoices,
			args: ({ props, model, queries: { first } }) => {
				const sought = soughtIn(model);
				return sought && Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
					? askedFor(props, sought, sought.label)
					: undefined;
			},
			onChange: () => NewFormMessage.Read({ late: false })
		}
	}
}).make({
	init: () => ({
		ready: false,
		open: true,
		pressed: true,
		made: null,
		stays: false,
		told: false,
		left: false,
		taken: null,
		other: null
	}),
	update: {
		Arrived: ($) => $.evolve({ ready: () => true }),
		Repeated: ($) => $.model,
		LetGo: ($) => $.evolve({ pressed: () => false }),
		Read: ($, { late }) => {
			const { model, queries } = $;
			const { made, taken, told } = model;
			const sought = soughtIn(model);
			if (!sought || told) return model;
			const found = late ? 'unread' : foundIn(queries.first, queries.second, sought.id);
			if (found === 'reading') return model;
			if (!made)
				return $.set({
					...model,
					other: typeof found === 'string' || !taken ? null : { id: found.id, label: found.label }
				});
			const open = model.open && model.stays;
			const next = $.set({ ...model, told: true, open });
			const ended = { left: model.left, closed: !open };
			if (found === 'hidden')
				return next.emit(NewFormEvents.Ended({ outcome: { isHidden: true, ...ended } }));
			const { id, label } = found === 'unread' ? made : found;
			return next
				.emit(NewFormEvents.Chose({ choice: { id, label }, closed: !model.open }))
				.emit(NewFormEvents.Ended({ outcome: { made: id, ...ended } }));
		},
		Saved: ($, { change, stays }) => {
			if (!change)
				return $.set({ ...$.model, open: false }).emit(NewFormEvents.Ended({ outcome: CLOSED }));
			const { kit } = $.props.layer.pages;
			const { id, record, labels } = change;
			const row = { record: { ...record, id }, labels } as unknown as AnyRow;
			const label = kit.titleOf(row, $.props.person);
			return $.set({ ...$.model, made: { id, label }, stays }).emit(
				NewFormEvents.Told({ news: { saved: { change, stays: true } } })
			);
		},
		Told: ($, { news }) => {
			const { saved, answer, drafts = {}, isUsed } = news;
			const { other } = $.model;
			if (saved) return $.emit(NewFormEvents.Told({ news }));
			if (isUsed && other)
				return $.set({ ...$.model, told: true, open: false })
					.emit(NewFormEvents.Chose({ choice: other, closed: false }))
					.emit(NewFormEvents.Ended({ outcome: CLOSED }));
			const taken = answer?.rejection ? takenBy(answer.rejection, drafts) : null;
			return $.set({
				...$.model,
				taken: taken && { ...taken, label: drafts[taken.field] ?? '' },
				other: null
			});
		},
		Closed: ($) =>
			$.set({ ...$.model, open: false }).emit(NewFormEvents.Ended({ outcome: CLOSED })),
		Waited: ($, { outcome }) => $.emit(NewFormEvents.Ended({ outcome })),
		Settled: ($) => {
			const { made, told } = $.model;
			return made && !told
				? $.evolve({ left: () => true })
				: $.emit(NewFormEvents.Ended({ outcome: { left: true } }));
		}
	},
	subscriptions: ({ props: { layer }, model: { pressed, made, told } }) => [
		Subscription.make('arrive', [], () =>
			Stream.fromEffect(
				Effect.promise(() => layer.pages.comeNear().catch(() => undefined)).pipe(
					Effect.as(NewFormMessage.Arrived())
				)
			)
		),
		pressed &&
			HtmlSubscription.onDocument(
				'keydown',
				({ key, repeat }) => (key === 'Enter' && repeat ? NewFormMessage.Repeated() : undefined),
				{ capture: true, preventDefault: true }
			),
		pressed && HtmlSubscription.onDocument('keyup', NewFormMessage.LetGo(), { capture: true }),
		made &&
			!told &&
			Subscription.make('late', [], () =>
				Stream.fromEffect(Effect.as(Effect.sleep('5 seconds'), NewFormMessage.Read({ late: true })))
			)
	],
	view: (h, { ready, open, taken, other }) => {
		const { layer, depth, person } = h.props;
		const { pages, text, given } = layer;
		const { create } = pages.kit;
		const told = (outcome: Outcome) => NewFormMessage.Waited({ outcome });
		if (!ready || !create) return waiting(h, false, told);
		return pages.formFor(create)(h, {
			key: 'form',
			props: {
				open,
				turn: 0,
				tries: 0,
				action: create.actionName,
				row: null,
				many: null,
				who: null,
				docks: false,
				person,
				given,
				nested: {
					depth,
					begins: beginningOf(pages.kit, text),
					about: (field, draft, busy, use) =>
						taken?.field === field && taken.label === draft && other
							? {
									clash: {
										by: '',
										text: `${other.label} exists already.`,
										choices: busy
											? []
											: [{ label: `Use ${other.label}`, onPress: use({ isUsed: true }) }]
									}
								}
							: null
				}
			},
			onEmit: {
				Placed: () => told({}),
				Typed: () => undefined,
				Saved: (saved) => NewFormMessage.Saved(saved),
				Started: () => undefined,
				Unanswered: () => undefined,
				Weighed: () => undefined,
				Told: ({ news }) => NewFormMessage.Told({ news }),
				Closed: () => NewFormMessage.Closed(),
				Released: () => undefined,
				Settled: () => NewFormMessage.Settled()
			},
			fallback: ({ _tag }) => waiting(h, _tag === 'Failure', told)
		});
	}
});
