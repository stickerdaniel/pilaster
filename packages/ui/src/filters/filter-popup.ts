import * as Schema from 'effect/Schema';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Button,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	Popover,
	PopoverContent,
	XIcon
} from '#repo/components/internal';
import { countriesIn, narrowingIn } from '#repo/core/internal';
import { pageLanguage, type ReadChoices } from '#repo/fields/internal';
import { FocusFirstInput } from '../focus-in-form.ts';
import type { Kit } from '../pages/kit.ts';
import { FilterList, type FilterItem } from './filter-list.ts';
import { FILLED, filterOptionsOf } from './filter-options.ts';
import { filterSpanOf, HAS_A_VALUE } from './filter-span.ts';
import { entriesOf, FilterState, openerId, quickIn } from './filter-bar.ts';
import { FilterGroup } from './filter-group.ts';
import {
	entryWords,
	isGroup,
	mayBeEmpty,
	membersOf,
	nameKey,
	titleOf,
	wordOf
} from './filter-words.ts';

const Values = Schema.Array(Schema.Unknown);
const Texts = Schema.Record(Schema.String, Schema.String);

const PopupMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	Typed: { text: Schema.String },
	Picked: { field: Schema.String },
	Changed: { field: Schema.String, values: Values, names: Texts },
	Removed: {},
	Closed: {},
	OpenedField: {}
});
const PopupEvents = UiSchema.TaggedEnum({
	Moved: { state: FilterState },
	Changed: { field: Schema.String, values: Values },
	Removed: { field: Schema.String }
});

const edgesOf = (none: string): readonly FilterItem[] => [
	{ value: 'null', label: none },
	{ value: FILLED, label: HAS_A_VALUE, apart: true }
];

const Body = Html.ref('FilterBody', 'div');

export const filterPopupOf = (kit: Kit) => {
	const { resource } = kit;
	const [FilterOptions, FilterSpan] = [filterOptionsOf(kit), filterSpanOf(kit)];

	const drawnAs = (field: string) => kit.filter(field) ?? kit.field(field);

	const itemsOf = (field: string): readonly FilterItem[] => {
		const drawn = drawnAs(field);
		const { kind, choices } = drawn;
		if (kind === 'country') {
			const language = pageLanguage();
			return countriesIn(language)
				.map(({ code, name }) => ({ value: JSON.stringify(code), label: name }))
				.sort((one, other) => one.label.localeCompare(other.label, language));
		}
		return (kind === 'boolean' || kind === 'archived' ? [true, false] : choices).map((value) => ({
			value: JSON.stringify(value),
			label: wordOf(drawn, value)
		}));
	};

	const noneOf = (field: string) => {
		if (!mayBeEmpty(kit, field)) return null;
		const { kind, title } = drawnAs(field);
		return kind === 'boolean' ? 'Not set' : `No ${title.toLowerCase()}`;
	};

	return Html.component({
		name: 'FilterPopup',
		props: Schema.Struct({
			id: Schema.String,
			list: Schema.String,
			person: Schema.String,
			state: FilterState,
			fields: Schema.Array(Schema.String),
			folded: Schema.Array(Schema.String),
			chosen: Schema.Record(Schema.String, Values),
			names: Texts,
			total: Schema.UndefinedOr(Schema.Number)
		}),
		model: Schema.Struct({
			phone: Schema.NullOr(Schema.Boolean),
			text: Schema.String,
			picked: Texts
		}),
		message: PopupMessage,
		events: PopupEvents,
		restore: false
	}).make({
		init: () => ({ phone: null, text: '', picked: {} }),
		onPropsChange: ({ state: { field, open } }, { state: previous }) =>
			open !== previous.open || (open && field !== previous.field)
				? PopupMessage.OpenedField()
				: undefined,
		update: {
			ChangedPhone: ($, { phone }) => $.evolve({ phone }),
			Typed: ($, { text }) => $.evolve({ text }),
			Picked: ($, { field }) => $.emit(PopupEvents.Moved({ state: { ...$.props.state, field } })),
			Changed: ($, { field, values, names }) =>
				$.evolve({ picked: { ...$.model.picked, ...names } }).emit(
					PopupEvents.Changed({ field, values })
				),
			Removed: ($) => {
				const { field } = $.props.state;
				return field === null ? $.model : $.emit(PopupEvents.Removed({ field }));
			},
			Closed: ($) => $.emit(PopupEvents.Moved({ state: { ...$.props.state, open: false } })),
			OpenedField: ($) => {
				const next = $.evolve({ text: '' });
				return $.props.state.open && $.model.phone
					? next.run(FocusFirstInput.make({ ref: Body }).pipe(Command.asNoop))
					: next;
			}
		},
		subscriptions: () => [
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				PopupMessage.ChangedPhone({ phone })
			)
		],
		view: (h, { phone, text, picked }) => {
			if (phone === null) return h.el('template');
			const { id, list, person, state, fields, folded, chosen, names, total } = h.props;
			const { open, field, from } = state;
			const values = field === null ? [] : (chosen[field] ?? []);
			const entries = entriesOf(kit, fields);
			const given = field === null ? [] : membersOf(kit, field, Object.keys(chosen));
			const stays =
				field !== null &&
				!folded.includes(field) &&
				(given.length > 0 || quickIn(entries, chosen).includes(field));
			const title = field === null ? 'Filters' : titleOf(kit, field);
			const narrowing = field === null || isGroup(kit, field) ? null : narrowingIn(resource, field);

			const menu = () =>
				FilterList(h, {
					key: 'menu',
					label: 'Find a filter',
					placeholder: 'Find a filter...',
					empty: 'No filter has this name.',
					items: entries.map((each) => {
						const note = entryWords(kit, each, chosen, names);
						return {
							value: each,
							label: titleOf(kit, each),
							...(note !== undefined && { note })
						};
					}),
					text,
					searchable: true,
					filtered: false,
					onType: (text) => PopupMessage.Typed({ text }),
					onPick: ([field = '']) => PopupMessage.Picked({ field })
				});

			const editorOf = (field: string): View.Content<typeof PopupMessage.Type, ReadChoices> => {
				if (isGroup(kit, field))
					return FilterGroup(h, {
						rows: membersOf(kit, field, fields).map((each) => ({
							field: each,
							title: kit.field(each).title,
							values: chosen[each] ?? []
						})),
						onPick: (each, values) => PopupMessage.Changed({ field: each, values, names: {} })
					});
				const none = noneOf(field);
				if (narrowing !== null)
					return FilterSpan(h, {
						key: field,
						props: { field, kind: narrowing, values, none, phone },
						onEmit: {
							Changed: ({ values }) => PopupMessage.Changed({ field, values, names: {} }),
							Finished: () => PopupMessage.Closed()
						}
					});
				const drawn = kit.filterField(field);
				const asks = drawn.relation !== undefined || drawn.kind === 'tags';
				const items = asks ? [] : itemsOf(field);
				const edges = none === null ? [] : edgesOf(none);
				const labelOf = (key: string) => {
					const value: unknown = JSON.parse(key);
					const name = nameKey(field, value);
					const known = [...edges, ...items].find((item) => item.value === key)?.label;
					return known ?? picked[name] ?? names[name] ?? (asks ? String(value) : key);
				};
				return FilterOptions(h, {
					key: field,
					props: {
						field,
						person,
						asks,
						edges,
						items,
						chosen: values.map((value) => {
							const key = JSON.stringify(value);
							return { value: key, label: labelOf(key) };
						})
					},
					onEmit: {
						Picked: ({ items }) =>
							PopupMessage.Changed({
								field,
								values: items.map(({ value }): unknown => JSON.parse(value)),
								names: Object.fromEntries(
									items.map(({ value, label }) => [nameKey(field, JSON.parse(value)), label])
								)
							})
					}
				});
			};

			const body = () =>
				h.div
					.ref(Body)
					.class('flex min-h-0 flex-auto flex-col')
					.children(field === null ? menu() : editorOf(field));
			const props = { id, open, triggerId: openerId(list, stays ? field : null) };
			const onEmit = {
				RequestedOpen: () => undefined,
				RequestedClose: () => PopupMessage.Closed(),
				Settled: () => undefined
			};
			return phone
				? Drawer(h, {
						key: 'drawer',
						props: { ...props, virtualKeyboard: true },
						onEmit: { ...onEmit, Snapped: () => undefined },
						view: (drawer) =>
							DrawerContent(h, drawer).children(
								DrawerHandle(h),
								h.div.class('flex shrink-0 items-center justify-between pt-3 pr-3 pl-4').children(
									drawer.title(h.h2.class('text-base font-medium')).children(title),
									Button(h, {
										variant: 'ghost',
										size: 'icon',
										class: 'max-md:size-10',
										element: drawer.close(h.button)
									})
										.attr('aria-label', 'Close')
										.children(Icon(h, XIcon))
								),
								body(),
								field !== null &&
									h.div.class('flex shrink-0 gap-2 border-t p-4').children(
										given.length > 0 &&
											Button(h, {
												variant: 'outline',
												size: 'default',
												class: 'h-10',
												onPress: PopupMessage.Removed()
											}).children('Remove'),
										Button(h, {
											variant: 'default',
											size: 'default',
											class: 'h-10 flex-1',
											onPress: PopupMessage.Closed()
										}).children(
											[
												'Show',
												total?.toLocaleString('en'),
												total === 1 ? kit.noun.one : kit.noun.other
											]
												.filter(Boolean)
												.join(' ')
										)
									)
							)
					})
				: Popover(h, {
						key: 'popover',
						props: { ...props, anchor: from, align: 'start', sideOffset: 4 },
						onEmit,
						view: (popover) =>
							PopoverContent(h, popover, {
								shows: field ?? '',
								class: cn(
									'gap-0 overflow-hidden p-0',
									narrowing === 'day' || narrowing === 'time' ? 'w-110' : 'w-64'
								)
							})
								.attr('aria-label', title)
								.children(body())
					});
		}
	});
};
