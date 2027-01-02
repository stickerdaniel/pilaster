import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Drawer, DrawerContent, DrawerHandle } from '#repo/components/internal';
import type { Kit } from '../pages/kit.ts';
import { CELL, CellSpot, To } from './cells.ts';
import { cellEditorOf, EditorProps } from './editor.ts';

const At = Schema.NullOr(EditorProps);

const DrawerMessage = UiSchema.TaggedEnum({
	Moved: { at: At },
	Left: {},
	Closed: { to: To },
	OpenedForm: {}
});

const DrawerEvents = UiSchema.TaggedEnum({ Closed: { to: To }, OpenedForm: {} });

const ShowCell = Mount.make('ShowCell', { args: { spot: CellSpot } }, (_, { spot }) =>
	Effect.sync(() => {
		const [id, field] = [spot.id, spot.field].map((part) => CSS.escape(part));
		document
			.querySelector(`[data-row="${id}"][${CELL}="${field}"]`)
			?.scrollIntoView({ block: 'center', inline: 'center' });
		return Component.noop;
	})
);

export const cellDrawerOf = (kit: Kit) => {
	const CellEditor = cellEditorOf(kit);
	return Html.component({
		name: 'CellDrawer',
		props: Schema.Struct({ at: At }),
		model: Schema.Struct({ shown: At, leaves: Schema.Boolean }),
		message: DrawerMessage,
		events: DrawerEvents,
		restore: false
	}).make({
		init: ({ props: { at } }) => ({ shown: at, leaves: false }),
		onPropsChange: ({ at }) => DrawerMessage.Moved({ at }),
		update: {
			Moved: ($, { at }) => $.set({ shown: at ?? $.model.shown, leaves: false }),
			Left: ($) => $.evolve({ leaves: () => true }),
			Closed: ($, closed) => $.emit(DrawerEvents.Closed(closed)),
			OpenedForm: ($) => $.emit(DrawerEvents.OpenedForm())
		},
		view: (h, { shown, leaves }) =>
			Drawer(h, {
				key: 'drawer',
				props: { open: h.props.at !== null, virtualKeyboard: true, finalFocus: false },
				onEmit: {
					RequestedOpen: () => undefined,
					RequestedClose: () => DrawerMessage.Left(),
					Settled: () => undefined,
					Snapped: () => undefined
				},
				view: (drawer) =>
					DrawerContent(h, drawer, { dims: false })
						.attr('aria-label', shown ? kit.field(shown.field).title : '')
						.children(
							DrawerHandle(h),
							shown &&
								h
									.el('template')
									.key(`show ${shown.box}`)
									.onMount(ShowCell({ spot: { id: shown.row.record.id, field: shown.field } })),
							shown &&
								CellEditor(h, {
									key: shown.box,
									props: { ...shown, leaves },
									onEmit: {
										Closed: ({ to }) => DrawerMessage.Closed({ to }),
										OpenedForm: () => DrawerMessage.OpenedForm()
									}
								})
						)
			})
	});
};
