import * as Schema from 'effect/Schema';
import { Component, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	ChangedDot,
	cn,
	FilterButton,
	FilterChip,
	Icon,
	XIcon,
	UNFOLDED
} from '#repo/components/internal';
import type { ReadChoices } from '#repo/fields/internal';
import { popupFallback } from '../pages/fallbacks.ts';
import type { Kit } from '../pages/kit.ts';
import {
	anyOf,
	entryOf,
	entryWords,
	membersOf,
	selectIn,
	titleOf,
	type Chosen,
	type Names
} from './filter-words.ts';

export const FILTER_KEY = 'F';
const MOST_SELECTS = 3;
const QUICK = 2;
const FOLDS_FROM = 6;
const BEFORE_FOLD = 4;

export const FilterOpener = Html.ref('FilterOpener', 'button');

export const FilterState = Schema.Struct({
	open: Schema.Boolean,
	field: Schema.NullOr(Schema.String),
	from: Schema.String,
	atRest: Schema.Boolean,
	changed: Schema.Boolean,
	unfolded: Schema.Boolean
});
export type FilterState = typeof FilterState.Type;

export const CLOSED: FilterState = {
	open: false,
	field: null,
	from: '',
	atRest: false,
	changed: false,
	unfolded: false
};

export const latePopup = (kit: Kit) =>
	Component.lazy('Filters', () =>
		import('./filter-popup.ts').then(({ filterPopupOf }) => filterPopupOf(kit))
	);

export const entriesOf = (kit: Kit, fields: readonly string[]) => [
	...new Set(fields.map((field) => entryOf(kit, field)))
];

export const needsButton = (entries: readonly string[]) => entries.length > MOST_SELECTS;

export const quickIn = (entries: readonly string[], chosen: Chosen) =>
	needsButton(entries) ? (Object.keys(chosen).length > 0 ? [] : entries.slice(0, QUICK)) : entries;

export const openerId = (list: string, field: string | null) => `filter-${list}-${field ?? ''}`;

export const openedBy = (
	state: FilterState,
	field: string | null,
	from: string,
	chosen: Chosen
): FilterState =>
	state.open && state.from === from && state.field === field
		? { ...state, open: false }
		: {
				...state,
				open: true,
				field,
				from,
				atRest: Object.keys(chosen).length === 0,
				changed: false
			};

export const filterBar = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly kit: Kit;
		readonly list: string;
		readonly person: string;
		readonly fields: readonly string[];
		readonly chosen: Chosen;
		readonly names: Names;
		readonly state: FilterState;
		readonly shortcut: boolean;
		readonly total: number | undefined;
		readonly marks: Readonly<Record<string, string>> | undefined;
		readonly others: View.Children<Msg, never>;
		readonly Popup: ReturnType<typeof latePopup>;
		readonly onState: (state: FilterState) => Msg;
		readonly onChange: (field: string, values: readonly unknown[]) => Msg;
		readonly onRemove: (fields: readonly string[], to: string) => Msg;
	}
): View.Content<Msg, ReadChoices> => {
	const { kit, list, fields, chosen, names, state, marks, Popup, onState } = options;
	const { open, field: opened, from, unfolded } = state;
	const entries = entriesOf(kit, fields);
	const set = entriesOf(kit, Object.keys(chosen));
	const hasButton = needsButton(entries);
	const button = openerId(list, null);
	const popup = `${button}popup`;
	const openerOf = (field: string | null) => {
		const id = openerId(list, field);
		return {
			id,
			ref: FilterOpener.at(id),
			popup: open && from === id ? popup : undefined,
			onPress: onState(openedBy(state, field, id, chosen))
		};
	};
	const removes = (entry: string) =>
		options.onRemove(
			membersOf(kit, entry, Object.keys(chosen)),
			hasButton ? button : openerId(list, entry)
		);
	const quick = quickIn(entries, open && state.atRest ? {} : chosen);
	const shown = [...new Set([...entries, ...set])].filter(
		(field) => set.includes(field) || quick.includes(field) || (open && opened === field)
	);
	const folds = hasButton && shown.length >= FOLDS_FROM;
	const folded = folds && !unfolded ? shown.slice(BEFORE_FOLD) : [];
	const chips = shown.map((field) => {
		const values = chosen[field] ?? [];
		const select =
			!hasButton &&
			!(open && opened === field) &&
			entries.includes(field) &&
			selectIn(
				kit,
				field,
				values
			)?.(h, {
				values: values as never,
				onPick: (values) => options.onChange(field, values)
			});
		return select
			? h.div
					.key(field)
					.class('flex w-32.5 items-center gap-1')
					.attr('title', marks?.[field])
					.children(select, ChangedDot(h, marks?.[field]))
			: FilterChip(h, {
					...openerOf(field),
					title: titleOf(kit, field),
					text: entryWords(kit, field, chosen, names),
					any: anyOf(kit, field),
					mark: marks?.[field],
					class: folded.includes(field) ? 'md:hidden' : '',
					onRemove: removes(field)
				}).key(field);
	});
	return h.div
		.class(
			cn(
				'flex items-center gap-2',
				hasButton
					? '-m-1 w-full overflow-x-auto p-1 [scrollbar-width:none] outline-hidden'
					: 'flex-wrap',
				unfolded && 'md:flex-wrap'
			)
		)
		.attrs({ role: 'group', 'aria-label': 'Filters', tabindex: '-1' })
		.children(
			hasButton &&
				FilterButton(h, {
					...openerOf(null),
					count: set.length,
					shortcut: options.shortcut ? FILTER_KEY : undefined
				}).key('button'),
			chips,
			folds &&
				Button(h, {
					variant: 'ghost',
					size: 'default',
					class: cn('max-md:hidden', UNFOLDED.ghost),
					onPress: onState({ ...state, unfolded: !unfolded })
				})
					.key('fold')
					.attr('aria-expanded', `${unfolded}`)
					.children(unfolded ? 'Fewer' : `${shown.length - BEFORE_FOLD} more`),
			options.others,
			!marks &&
				set.length > 0 &&
				Button(h, {
					variant: 'ghost',
					size: 'default',
					class: 'max-md:h-10',
					onPress: options.onRemove(Object.keys(chosen), button)
				})
					.key('clear')
					.children(Icon(h, XIcon), hasButton ? 'Clear all' : 'Clear'),
			from !== '' &&
				Popup(h, {
					key: 'popup',
					props: {
						id: popup,
						list,
						person: options.person,
						state,
						fields,
						folded,
						chosen,
						names,
						total: options.total
					},
					onEmit: {
						Moved: ({ state }) => onState(state),
						Changed: ({ field, values }) => options.onChange(field, values),
						Removed: ({ field }) => removes(field)
					},
					fallback: ({ _tag }) => popupFallback(h, 'The filter', _tag === 'Failure')
				})
		);
};
