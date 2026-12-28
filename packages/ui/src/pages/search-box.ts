import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Button, Icon, SearchIcon } from '#repo/components/internal';
import type { Desk } from './desk.ts';
import { searchFallback } from './fallbacks.ts';
import type { Navigation } from './navigation.ts';
import type { AnyRoutes } from './routes.ts';
import { Here } from './search-here.ts';

const BoxMessage = UiSchema.TaggedEnum({
	Opened: { byButton: Schema.Boolean },
	PressedSlash: {},
	PressedKeys: {},
	PressedKey: { key: Schema.String },
	Asked: { resource: Schema.String, action: Schema.String },
	Placed: {},
	Closed: {},
	Settled: {}
});

const BoxEvents = UiSchema.TaggedEnum({
	Asked: { resource: Schema.String, action: Schema.String }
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

	return Html.component({
		name: 'SearchBox',
		props: Schema.Struct({ person: Schema.String, here: Schema.NullOr(Here) }),
		model: Schema.Struct({
			shows: Schema.NullOr(Schema.Literals(['search', 'keys'])),
			open: Schema.Boolean,
			placed: Schema.Boolean,
			byButton: Schema.Boolean,
			text: Schema.String
		}),
		message: BoxMessage,
		events: BoxEvents
	}).make({
		init: () => ({ shows: null, open: false, placed: false, byButton: false, text: '' }),
		update: {
			Opened: ($, { byButton }) =>
				$.model.open
					? $.model
					: $.set({ shows: 'search', open: true, placed: false, byButton, text: '' }),
			PressedKeys: ($) =>
				$.model.open
					? $.model
					: $.set({ shows: 'keys', open: true, placed: true, byButton: false, text: '' }),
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
			Placed: ($) => $.evolve({ placed: () => true }),
			Closed: ($) => $.evolve({ open: () => false }),
			Settled: ($) => ($.model.open ? $.model : $.evolve({ shows: () => null }))
		},
		subscriptions: ({ model: { open, placed } }) => [
			open && !placed
				? HtmlSubscription.onDocument(
						'keydown',
						({ key, ctrl, meta, alt, composing }) =>
							ctrl || meta || alt || composing ? undefined : BoxMessage.PressedKey({ key }),
						{ capture: true, preventDefault: true }
					)
				: HtmlSubscription.shortcuts([
						...['k', 'K'].map((key) => ({
							key,
							mod: true,
							shift: false,
							whileTyping: true,
							whileModal: true,
							message: BoxMessage.Opened({ byButton: false })
						})),
						{ key: '/', message: BoxMessage.PressedSlash() },
						{ key: '?', message: BoxMessage.PressedKeys() }
					])
		],
		view: (h, { shows, open, byButton, text }) => {
			const { person, here } = h.props;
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
						props: { open, text, person, here, triggerId: byButton ? BUTTON : null },
						onEmit: {
							...close,
							Asked: (asked) => BoxMessage.Asked(asked),
							Placed: () => BoxMessage.Placed()
						},
						fallback: ({ _tag }) => searchFallback(h, text, _tag === 'Failure')
					}),
				shows === 'keys' && Keys(h, { key: 'keys', props: { open }, onEmit: close })
			);
		}
	});
};
