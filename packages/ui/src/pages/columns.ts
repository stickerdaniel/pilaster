import * as Schema from 'effect/Schema';
import { UiSchema, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Popover } from 'effect/ui/kit';
import {
	Button,
	Checkbox,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	XIcon
} from '#repo/components/internal';
import { alwaysIn, isOther, withTrends, type Kit } from './kit.ts';
import { COLUMNS_POPUP } from './parts.ts';
import { Choice, Columns } from './person-store.ts';

const ColumnsEvents = UiSchema.TaggedEnum({ Chose: { choice: Schema.NullOr(Choice) }, Closed: {} });
const ColumnsMessage = UiSchema.TaggedEnum({
	Closed: {},
	Reset: {},
	Toggled: { field: Schema.String, shown: Schema.Boolean },
	ChangedPhone: { phone: Schema.Boolean }
});

const ALWAYS = `${COLUMNS_POPUP}-always`;
const NOTE = 'text-xs text-muted-foreground';

export const columnsPopupOf = (kit: Kit) => {
	const { fields } = kit.resource.schema;
	const trends = new Map(kit.trends.map(({ id, title }) => [id, title]));
	const startFor = (person: string) => withTrends(kit.seenBy(person).list, kit.trendsFor(person));
	return Html.component({
		name: 'Columns',
		props: Schema.Struct({
			open: Schema.Boolean,
			person: Schema.String,
			kept: Columns,
			shown: Schema.Array(Schema.String)
		}),
		model: Schema.Struct({ phone: Schema.NullOr(Schema.Boolean) }),
		message: ColumnsMessage,
		events: ColumnsEvents,
		restore: false
	}).make({
		init: () => ({ phone: null }),
		update: {
			ChangedPhone: (_, { phone }) => ({ phone }),
			Toggled: ($, { field, shown }) => {
				const start = startFor($.props.person);
				const gone = Object.keys($.props.kept).filter(
					(id) => !start.includes(id) && !(id in fields) && !trends.has(id)
				);
				const choice = {
					...Object.fromEntries(gone.map((id) => [id, undefined])),
					[field]: shown === start.includes(field) ? undefined : shown
				};
				return $.emit(ColumnsEvents.Chose({ choice }));
			},
			Reset: ($) => $.emit(ColumnsEvents.Chose({ choice: null })),
			Closed: ($) => $.emit(ColumnsEvents.Closed())
		},
		subscriptions: () => [
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				ColumnsMessage.ChangedPhone({ phone })
			)
		],
		view: (h, { phone }) => {
			if (phone === null) return h.el('template');
			const { open, person, shown } = h.props;
			const start = startFor(person);
			const always = alwaysIn(kit, start);
			const props = { open, id: COLUMNS_POPUP };
			const onEmit = {
				RequestedOpen: () => undefined,
				RequestedClose: () => ColumnsMessage.Closed(),
				Settled: () => undefined
			};
			const contents = (): View.Children<typeof ColumnsMessage.Type, never> => [
				h.ul.class('min-h-0 flex-auto overflow-y-auto p-1 max-md:px-2').children(
					[...start, ...Object.keys(fields).filter(isOther(kit, person, start))].map((id) =>
						h.li
							.key(id)
							.class('flex items-center rounded-sm pr-2 hover:bg-accent')
							.children(
								Checkbox(h, {
									label: trends.get(id) ?? kit.field(id).title,
									class: 'min-h-8 min-w-0 flex-1 px-2 py-1 font-normal max-md:min-h-11',
									checked: shown.includes(id),
									readonly: id === always,
									describedBy: id === always ? ALWAYS : undefined,
									onToggle: ({ checked }) => ColumnsMessage.Toggled({ field: id, shown: checked })
								}),
								id === always && h.span.id(ALWAYS).class(NOTE).children('Always shown')
							)
					)
				),
				h.div
					.class('flex shrink-0 items-center justify-between border-t py-1 pr-1 pl-3 max-md:p-4')
					.children(
						h.span.class(NOTE).children('Kept in this browser'),
						Button(h, {
							variant: phone ? 'outline' : 'ghost',
							size: phone ? 'default' : 'sm',
							onPress: ColumnsMessage.Reset()
						}).children('Reset')
					)
			];
			return phone
				? Drawer(h, {
						key: 'drawer',
						props,
						onEmit: { ...onEmit, Snapped: () => undefined },
						view: (drawer) =>
							DrawerContent(h, drawer).children(
								DrawerHandle(h),
								h.div.class('flex shrink-0 items-center justify-between py-3 pr-3 pl-4').children(
									drawer.title(h.h2.class('text-base font-medium')).children('Columns'),
									Button(h, {
										variant: 'ghost',
										size: 'icon',
										element: drawer.close(h.button)
									})
										.attr('aria-label', 'Close')
										.children(Icon(h, XIcon))
								),
								contents()
							)
					})
				: Popover(h, {
						key: 'popover',
						props: { ...props, align: 'end', sideOffset: 4 },
						onEmit,
						view: (popover) =>
							popover
								.portal(h.div)
								?.children(
									popover
										.positioner(h.div)
										.children(
											popover
												.popup(
													h.div.class(
														'flex max-h-(--available-height) w-64 flex-col rounded-md bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0'
													)
												)
												.attr('aria-label', 'Columns')
												.children(contents())
										)
								) ?? h.el('template')
					});
		}
	});
};
