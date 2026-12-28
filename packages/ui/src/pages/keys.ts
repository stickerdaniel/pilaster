import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, Dialog, DialogContent, Icon, Kbd, XIcon } from '#repo/components/internal';
import { FILTER_KEY } from '../filters/filter-bar.ts';
import { modKey } from './search-keys.ts';

const KeysMessage = UiSchema.TaggedEnum({ RequestedClose: {}, SettledClosed: {} });
const KeysEvents = UiSchema.TaggedEnum({ Closed: {}, Settled: {} });

const groupsFor = (mod: string) =>
	[
		[
			'Everywhere',
			[
				['Search everything', [mod, 'K']],
				['Search this list', ['/']],
				['Undo the last archive', [mod, 'Z']],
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
				['Change the value in a cell', ['F2']]
			]
		],
		['In a form', [['Save and keep editing', [mod, 'S']]]]
	] as const;

export const Keys = Html.component({
	name: 'Keys',
	props: Schema.Struct({ open: Schema.Boolean }),
	model: Schema.Null,
	message: KeysMessage,
	events: KeysEvents,
	restore: false
}).make({
	init: () => null,
	update: {
		RequestedClose: ($) => $.emit(KeysEvents.Closed()),
		SettledClosed: ($) => $.emit(KeysEvents.Settled())
	},
	view: (h) =>
		Dialog(h, {
			props: { open: h.props.open },
			onEmit: {
				RequestedOpen: () => undefined,
				RequestedClose: () => KeysMessage.RequestedClose(),
				Settled: ({ open }) => (open ? undefined : KeysMessage.SettledClosed())
			},
			view: (dialog) =>
				DialogContent(h, dialog, { shape: 'dialog', class: 'gap-5 p-6' }).children(
					dialog.title(h.h2.class('text-base font-medium')).children('Keys'),
					groupsFor(modKey()).map(([title, rows]) =>
						h.div
							.key(title)
							.class('flex flex-col gap-2')
							.children(
								h.h3.class('text-xs font-medium text-muted-foreground').children(title),
								h.dl.class('flex flex-col gap-2').children(
									rows.map(([name, keys]) =>
										h.div
											.key(name)
											.class('flex items-center justify-between gap-4')
											.children(
												h.dt.children(name),
												h.dd
													.class('flex gap-1')
													.children(keys.map((key) => Kbd(h).key(key).children(key)))
											)
									)
								)
							)
					),
					Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class: 'absolute top-4 right-4',
						element: dialog.close(h.button)
					})
						.attr('aria-label', 'Close')
						.children(Icon(h, XIcon))
				)
		})
});
