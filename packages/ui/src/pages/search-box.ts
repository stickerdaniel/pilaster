import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Button, Icon, SearchIcon } from '#repo/components/internal';
import type { Desk } from './desk.ts';
import { searchFallback } from './fallbacks.ts';
import type { Navigation } from './navigation.ts';
import { Choice } from './person-store.ts';
import type { AnyRoutes } from './routes.ts';
import { Here } from './search-here.ts';
import { isInSearch } from './search-keys.ts';

const BoxMessage = UiSchema.TaggedEnum({
	Opened: { byButton: Schema.Boolean },
	PressedSlash: {},
	PressedKeys: {},
	PressedKey: { key: Schema.String },
	Asked: { resource: Schema.String, action: Schema.String },
	Toggled: { letters: Schema.Boolean },
	Closed: {},
	Dropped: {},
	Settled: {}
});

const BoxEvents = UiSchema.TaggedEnum({
	Asked: { resource: Schema.String, action: Schema.String },
	Toggled: { letters: Schema.Boolean }
});

const BUTTON = 'open-search';

const FocusListSearch = Command.make('FocusListSearch', {}, () =>
	Effect.sync(() => {
		const fields = [...document.querySelectorAll<HTMLInputElement>('main input[type=search]')];
		const field = fields.find((each) => each.checkVisibility());
		field?.focus();
		return field !== undefined;
	})
);

const after = (text: string, key: string) => {
	if (key === 'Backspace') return text.slice(0, -1);
	return [...key].length === 1 ? text + key : text;
};

export const searchBoxOf = (
	desks: ReadonlyMap<string, Desk>,
	routes: AnyRoutes,
	navigation: Navigation
) => {
	const Search = Component.lazy('Search', () =>
		import('./search.ts').then(({ searchOf }) => searchOf(desks, routes, navigation))
	);
	const Keys = Component.lazy('Keys', () => import('./keys.ts').then(({ Keys }) => Keys));
	const calendar = [...desks.values()].some(({ entry }) => entry.resource.calendar);

	return Html.component({
		name: 'SearchBox',
		props: Schema.Struct({
			person: Schema.String,
			here: Schema.NullOr(Here),
			letters: Schema.Boolean,
			views: Schema.optional(Choice),
			asks: Schema.Int
		}),
		model: Schema.Struct({
			shows: Schema.NullOr(Schema.Literals(['search', 'keys'])),
			open: Schema.Boolean,
			byButton: Schema.Boolean,
			text: Schema.String
		}),
		message: BoxMessage,
		events: BoxEvents
	}).make({
		init: () => ({ shows: null, open: false, byButton: false, text: '' }),
		onPropsChange: ({ asks }, previous) =>
			asks === previous.asks ? undefined : BoxMessage.PressedKeys(),
		update: {
			Opened: ($, { byButton }) =>
				$.model.open && $.model.shows === 'search'
					? $.model
					: $.set({ shows: 'search', open: true, byButton, text: '' }),
			PressedKeys: ($) =>
				$.model.open ? $.model : $.set({ shows: 'keys', open: true, byButton: false, text: '' }),
			PressedSlash: ($) =>
				$.run(
					FocusListSearch.make({}).pipe(
						Command.map((isFocused) =>
							isFocused ? Component.noop : BoxMessage.Opened({ byButton: false })
						)
					)
				),
			PressedKey: ($, { key }) =>
				key === 'Escape'
					? $.set({ ...$.model, shows: null, open: false })
					: $.evolve({ text: (text) => after(text, key) }),
			Asked: ($, asked) => $.emit(BoxEvents.Asked(asked)),
			Toggled: ($, { letters }) => $.emit(BoxEvents.Toggled({ letters })),
			Dropped: ($) => $.set({ ...$.model, shows: null, open: false }),
			Closed: ($) => $.evolve({ open: () => false }),
			Settled: ($) => ($.model.open ? $.model : $.evolve({ shows: () => null }))
		},
		subscriptions: ({ model: { open, shows }, props: { letters } }) => [
			open &&
				shows === 'search' &&
				HtmlSubscription.onDocument(
					'keydown',
					({ key, ctrl, meta, alt, composing }) =>
						ctrl || meta || alt || composing || isInSearch()
							? undefined
							: BoxMessage.PressedKey({ key }),
					{ capture: true, preventDefault: true }
				),
			HtmlSubscription.shortcuts([
				...['k', 'K'].map((key) => ({
					key,
					mod: true,
					shift: false,
					whileTyping: true,
					whileModal: true,
					message: BoxMessage.Opened({ byButton: false })
				})),
				...(open
					? [{ key: 'Escape', whileTyping: true, message: BoxMessage.Dropped() } as const]
					: []),
				...(letters
					? [
							{ key: '/', message: BoxMessage.PressedSlash() },
							{ key: '?', message: BoxMessage.PressedKeys() }
						]
					: [])
			])
		],
		view: (h, { shows, open, byButton, text }) => {
			const { person, here, letters, views } = h.props;
			const close = { Closed: () => BoxMessage.Closed(), Settled: () => BoxMessage.Settled() };
			return h.div.class('contents').children(
				Button(h, {
					variant: 'ghost',
					size: 'icon-sm',
					class:
						'relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.75 md:w-48 md:justify-start md:bg-sidebar-accent md:px-2.5 lg:w-56 xl:w-64',
					onPress: BoxMessage.Opened({ byButton: true })
				})
					.id(BUTTON)
					.attrs({
						'aria-label': 'Search everything',
						'aria-haspopup': 'dialog',
						'aria-keyshortcuts': 'Control+K Meta+K'
					})
					.children(
						Icon(h, SearchIcon, 'md:hidden'),
						h.span.class('max-md:hidden').children('Search...')
					),
				shows === 'search' &&
					Search(h, {
						key: 'search',
						props: { open, text, person, here, views, triggerId: byButton ? BUTTON : null },
						onEmit: {
							...close,
							Asked: (asked) => BoxMessage.Asked(asked)
						},
						fallback: ({ _tag }) =>
							searchFallback(h, text, _tag === 'Failure' ? 'The search' : null)
					}),
				shows === 'keys' &&
					Keys(h, {
						key: 'keys',
						props: { open, letters, calendar },
						onEmit: { ...close, Toggled: (toggled) => BoxMessage.Toggled(toggled) },
						fallback: ({ _tag }) =>
							_tag === 'Failure' ? searchFallback(h, text, 'The list of keys') : h.el('template')
					})
			);
		}
	});
};
