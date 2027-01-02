import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	cn,
	Dialog,
	SurfaceContent,
	Icon,
	Kbd,
	SCROLL_RING,
	ScrollStop,
	Switch,
	XIcon
} from '#repo/components/internal';
import { FILTER_KEY } from '../filters/filter-bar.ts';
import { modKey, NEW_KEY } from './search-keys.ts';

const KeysMessage = UiSchema.TaggedEnum({
	Toggled: { checked: Schema.Boolean },
	RequestedClose: {},
	SettledClosed: {}
});
const KeysEvents = UiSchema.TaggedEnum({
	Toggled: { letters: Schema.Boolean },
	Closed: {},
	Settled: {}
});

type Group = readonly [string, ReadonlyArray<readonly [string, readonly string[]]>];

const LETTERS = 'keys-with-one-letter';

const IN_CALENDAR: Group = [
	'In a calendar',
	[
		['Go forward', ['J', 'N']],
		['Go back', ['K', 'P']],
		['Go to today', ['T']],
		['Show the day', ['D', '1']],
		['Show the week', ['W', '2']],
		['Show the month', ['M', '3']],
		['Go to the small month', ['G']],
		['Go to the next entry', ['↑', '↓', '←', '→']],
		['Add an entry', [NEW_KEY]],
		['Edit the entry', ['E']],
		['Move the entry', ['Space']],
		['Delete the entry', ['Del']]
	]
];

const groupsFor = (mod: string, calendar: boolean): readonly Group[] => [
	[
		'Everywhere',
		[
			['Search everything', [mod, 'K']],
			['Search this list', ['/']],
			['Undo the last change', [mod, 'Z']],
			['Go to the messages and back', ['F6']],
			['Show all keys', ['?']]
		]
	],
	[
		'In the search',
		[
			['Go to the next or the previous result', ['↑', '↓']],
			['Open the result', ['↵']],
			['Open the result in a new tab', [mod, '↵']],
			['Close the search', ['Esc']]
		]
	],
	[
		'In a list',
		[
			['Open the filters', [FILTER_KEY]],
			['Add a record', [NEW_KEY]],
			['Change the value in a cell', ['F2']]
		]
	],
	['In a form', [['Save and keep editing', [mod, 'S']]]],
	...(calendar ? [IN_CALENDAR] : [])
];

const isLetter = (key: string) => /^[\dA-Z/?]$/.test(key);

export const Keys = Html.component({
	name: 'Keys',
	props: Schema.Struct({
		open: Schema.Boolean,
		letters: Schema.Boolean,
		calendar: Schema.Boolean
	}),
	model: Schema.Null,
	message: KeysMessage,
	events: KeysEvents,
	restore: false
}).make({
	init: () => null,
	update: {
		Toggled: ($, { checked }) => $.emit(KeysEvents.Toggled({ letters: checked })),
		RequestedClose: ($) => $.emit(KeysEvents.Closed()),
		SettledClosed: ($) => $.emit(KeysEvents.Settled())
	},
	view: (h) => {
		const { open, letters, calendar } = h.props;
		return Dialog(h, {
			props: { open },
			onEmit: {
				RequestedOpen: () => undefined,
				RequestedClose: () => KeysMessage.RequestedClose(),
				Settled: ({ open }) => (open ? undefined : KeysMessage.SettledClosed())
			},
			view: (dialog) =>
				SurfaceContent(h, dialog, {
					shape: 'dialog',
					class: cn('gap-5 p-6', calendar && 'md:max-w-2xl')
				}).children(
					dialog.title(h.h2.class('text-base font-medium')).children('Keys'),
					h.div
						.class(
							cn(
								'-mx-3 -my-1 min-h-0 overflow-y-auto rounded-md px-3 py-1',
								calendar ? 'gap-10 max-md:space-y-5 md:columns-2' : 'space-y-5',
								SCROLL_RING
							)
						)
						.onMount(ScrollStop({ name: 'Keys' }))
						.children(
							groupsFor(modKey(), calendar).map(([title, rows]) =>
								h.div
									.key(title)
									.class(
										cn('flex break-inside-avoid flex-col gap-2', calendar && 'md:not-last:pb-5')
									)
									.children(
										h.h3.class('text-xs font-medium text-muted-foreground').children(title),
										h.dl.class('flex flex-col gap-2').children(
											rows.map(([name, keys]) =>
												h.div
													.key(name)
													.class('flex items-center justify-between gap-4')
													.children(
														h.dt
															.class(
																cn(
																	!letters &&
																		keys.every(isLetter) &&
																		'text-muted-foreground line-through'
																)
															)
															.children(name),
														h.dd
															.class('flex gap-1')
															.children(keys.map((key) => Kbd(h).key(key).children(key)))
													)
											)
										)
									)
							)
						),
					h.div.class('flex shrink-0 items-center justify-between gap-4 border-t pt-5').children(
						h.div.class('flex flex-col gap-1').children(
							h.label.attr('for', LETTERS).class('font-medium').children('Keys with one letter'),
							h.p
								.id(`${LETTERS}-note`)
								.class('text-muted-foreground')
								.children(
									calendar ? 'Such as /, F and the letters of a calendar.' : 'Such as /, F and C.'
								)
						),
						Switch(h, {
							id: LETTERS,
							checked: letters,
							describedBy: `${LETTERS}-note`,
							onToggle: KeysMessage.Toggled
						})
					),
					Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class: 'absolute top-4 right-4',
						element: dialog.initialFocus(dialog.close(h.button))
					})
						.attr('aria-label', 'Close')
						.children(Icon(h, XIcon))
				)
		});
	}
});
