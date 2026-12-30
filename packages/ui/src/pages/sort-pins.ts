import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	Icon,
	SortableList,
	SortableListContent,
	SortableListHandle,
	SortableListItem,
	SortableListStatus,
	SortableListSteps,
	XIcon
} from '#repo/components/internal';
import { Focus } from '../focus.ts';
import { MenuLink } from '../menu-rows.ts';
import { DragByHandle } from './drag-by-handle.ts';

const Message = UiSchema.TaggedEnum({
	Moved: { entry: Schema.String, to: Schema.Int },
	Unpinned: { entry: Schema.String }
});

const Unpin = Html.ref('Unpin', 'button');

export const SortPins = Html.component({
	name: 'SortPins',
	props: Schema.Struct({ pins: Schema.Array(MenuLink), isSheet: Schema.Boolean }),
	model: Schema.Null,
	message: Message,
	events: Message,
	restore: false
}).make({
	init: () => null,
	update: {
		Moved: ($, moved) => $.emit(moved),
		Unpinned: ($, unpinned) => {
			const { pins } = $.props;
			const at = pins.findIndex(({ entry }) => entry === unpinned.entry);
			const next = pins[at + 1] ?? pins[at - 1];
			const after = $.emit(unpinned);
			return next
				? after.run(Focus.make({ ref: Unpin.at(next.entry) }).pipe(Command.asNoop))
				: after;
		}
	},
	view: (h) => {
		const { pins, isSheet } = h.props;
		const labelOf = (entry: string) => pins.find((pin) => pin.entry === entry)?.label ?? '';
		const target = isSheet ? 'size-10' : 'size-8';
		return SortableList(h, {
			props: { items: pins.map(({ entry }) => entry), disabled: pins.length < 2 },
			onEmit: ({ from, to }) => Message.Moved({ entry: pins[from]?.entry ?? '', to }),
			view: (list) =>
				h.div.children(
					SortableListContent(h, list, { class: 'flex flex-col' })
						.attr('aria-label', 'Pinned')
						.children(
							pins.map(({ entry, label }) =>
								SortableListItem(h, list, {
									id: entry,
									class: 'rounded-md bg-sidebar data-dragging:z-20'
								})
									.onMount(DragByHandle())
									.children(
										h.div.class('flex items-center').children(
											SortableListHandle(h, list, {
												id: entry,
												label: `Move ${label}`,
												class: `${target} shrink-0 pointer-coarse:after:inset-0`
											}),
											h.span.class('min-w-0 flex-1 truncate text-sm').children(label),
											Button(h, {
												variant: 'ghost',
												size: 'icon-sm',
												class: `${target} text-muted-foreground`,
												onPress: Message.Unpinned({ entry })
											})
												.ref(Unpin.at(entry))
												.attr('aria-label', `Unpin ${label}`)
												.children(Icon(h, XIcon))
										),
										SortableListSteps(h, list, {
											id: entry,
											up: 'Move up',
											down: 'Move down',
											putBack: 'Put back',
											placeHere: 'Place',
											class: 'gap-1.5 px-1 pt-1 pb-2 md:pointer-fine:hidden'
										})
									)
							)
						),
					SortableListStatus(h, list, ({ _tag, id, position, count }) => {
						const place = `number ${position} of ${count}`;
						if (_tag === 'PickedUp')
							return `${labelOf(id)} lifted from ${place}. The arrows move it, Enter places it, Escape puts it back.`;
						if (_tag === 'Cancelled') return `${labelOf(id)} is back at ${place}.`;
						if (_tag === 'Dropped') return `${labelOf(id)} is now ${place}.`;
						return `${labelOf(id)} will go to ${place}.`;
					})
				)
		});
	}
});
