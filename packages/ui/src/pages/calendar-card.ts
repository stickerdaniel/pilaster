import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	Button,
	buttonClass,
	CalendarDot,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	DropdownMenu,
	Icon,
	Popover,
	PopoverContent,
	SCROLL_RING,
	ScrollStop,
	wholeSpanText,
	XIcon,
	type CalendarEntry
} from '#repo/components/internal';
import type { AnyAction, Calendar } from '#repo/core/internal';
import type { CalendarEntries } from './calendar-entries.ts';
import type { Room } from './calendar-rooms.ts';
import { iconOf } from './action-icon.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit } from './kit.ts';
import { itemOf, linkItemOf } from './parts.ts';

const TAP = 'h-10';
const TAP_ICON = 'size-10';
const ROW = 'grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-3';
const VALUE =
	'flex min-h-5 min-w-0 items-center gap-2 overflow-hidden **:data-[slot=avatar]:size-5 **:data-[slot=avatar-fallback]:text-[0.625rem] [&_[data-slot=avatar]+*]:font-normal';

type Parts = Component.Headless.Parts<typeof Popover> | Component.Headless.Parts<typeof Drawer>;

export const calendarCardOf = (kit: Kit, calendar: Calendar, entries: CalendarEntries) => {
	const { start, end, beside } = calendar;
	const { update } = kit;

	const fieldsOn = (row: AnyRow, person: string) => {
		const [name] = entries.namesOf(row, person);
		const apart = new Set([start, end, name?.id, ...Object.keys(calendar.outlined)]);
		const values = valuesOf(row.record);
		return kit
			.seenBy(person)
			.list.filter((id) => !apart.has(id) && !kit.isHidden(id, person, values, row.withheld));
	};

	const offersOn = (row: AnyRow) => {
		const main = kit.mainOffers(row.available);
		const others = kit.otherOffers(row.available);
		const edit = others.find(({ action }) => action === update);
		return { main, edit, rest: others.filter((offer) => offer !== edit) };
	};

	return <Msg>(
		h: Html.H<Msg>,
		{
			row,
			entry,
			room,
			anchor,
			person,
			phone,
			now,
			onAction,
			onClose
		}: {
			readonly row: AnyRow;
			readonly entry: CalendarEntry;
			readonly room: Room | undefined;
			readonly anchor: string;
			readonly person: string;
			readonly phone: boolean;
			readonly now: number;
			readonly onAction: (action: AnyAction) => NoInfer<Msg>;
			readonly onClose: NoInfer<Msg>;
		}
	): View.Content<Msg> => {
		const values = valuesOf(row.record);
		const title = entry.title;
		const { main, edit, rest } = offersOn(row);
		const isOpen = ({ reason }: { readonly reason: string | undefined }) => reason === undefined;
		const beforeEdit = main.filter(isOpen).slice(0, edit && isOpen(edit) ? 1 : 2);
		const inMenu = [
			...main.filter((offer) => !beforeEdit.includes(offer)),
			...(edit && !isOpen(edit) ? [edit] : []),
			...rest
		];
		const links = kit.linksOn(row, person);
		const [only] = inMenu;
		const isAlone = inMenu.length === 1 && links.length === 0 && only && isOpen(only);
		const actionNamed = (name: string) => inMenu.find(({ action }) => action.actionName === name);
		const press = (action: AnyAction, look: 'default' | 'outline') =>
			Button(h, {
				variant: action.danger ? 'outline' : look,
				size: 'default',
				class: phone ? TAP : '',
				onPress: onAction(action)
			})
				.key(action.actionName)
				.children(action.title);

		const badges = Object.keys(calendar.outlined)
			.filter((id) => !kit.isHidden(id, person, values, row.withheld))
			.map((id) => {
				const field = kit.field(id);
				return h.span
					.key(id)
					.class('shrink-0')
					.children(field.cell(h, { value: values[id] as never, label: labelsOf(row)[id], now }));
			});

		const line = (key: string, name: string, value: View.Children<Msg, never>) =>
			h.div
				.key(key)
				.class(ROW)
				.children(
					h.dt.class('truncate text-muted-foreground').attr('title', name).children(name),
					h.dd.class(VALUE).children(value)
				);

		const list = h.dl.class('flex flex-col gap-2').children(
			line('time', 'Time', [wholeSpanText(entry)]),
			fieldsOn(row, person).map((id) => {
				const field = kit.field(id);
				const [value, label] = [values[id], labelsOf(row)[id]];
				if (id === beside && room)
					return line(id, field.title, [
						CalendarDot(h, { color: room.color }),
						h.span.class('truncate').children(room.name),
						room.note !== undefined &&
							h.span.class('shrink-0 text-muted-foreground').children(room.note)
					]);
				const own = kit.cells[id];
				return line(id, field.title, [
					own
						? own(h, { value, label, record: values, now })
						: field.cell(h, { value: value as never, label, now, record: row.record.id })
				]);
			})
		);

		const rows = h.div
			.class(cn('min-h-0 overflow-y-auto px-4 pb-4', SCROLL_RING))
			.onMount(ScrollStop({ name: title }))
			.children(list);

		const foot = h.div
			.class('flex shrink-0 items-center gap-2 border-t bg-muted/50 px-4 py-3')
			.children(
				isAlone
					? Button(h, {
							variant: 'ghost',
							size: 'icon',
							class: cn('-ml-2', phone && TAP_ICON),
							onPress: onAction(only.action)
						})
							.attrs({ 'aria-label': only.action.title, title: only.action.title })
							.children(Icon(h, iconOf(kit, only.action)))
					: (inMenu.length > 0 || links.length > 0) &&
							h.div.class('-ml-2').children(
								DropdownMenu(h, {
									key: 'more',
									props: {
										label: 'More actions',
										variant: 'ghost',
										size: 'icon',
										align: 'start',
										items: [...inMenu.map(itemOf), ...links.map(linkItemOf)]
									},
									onEmit: {
										Opened: () => undefined,
										Picked: ({ value }) => {
											const picked = actionNamed(value);
											return picked && onAction(picked.action);
										}
									}
								})
							),
				h.div.class('ml-auto flex items-center gap-2').children(
					beforeEdit.map(({ action }) => press(action, 'outline')),
					kit.mayOpen(person, 'record') &&
						h.a
							.key('open')
							.class(buttonClass({ variant: 'outline', size: 'default', class: phone ? TAP : '' }))
							.attr('href', kit.recordHref(row.record.id))
							.children('Open'),
					edit && isOpen(edit) && press(edit.action, 'default')
				)
			);

		const contents = (parts: Parts) => {
			const heading = parts
				.title(h.h2.class(cn('min-w-0 font-medium wrap-anywhere', !phone && 'text-base')))
				.attr('lang', kit.langOf(title))
				.children(title);
			const close = Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				class: phone ? cn(TAP_ICON, 'absolute top-6.5 right-2') : 'ml-auto shrink-0',
				element: parts.close(h.button)
			})
				.attr('aria-label', 'Close')
				.children(Icon(h, XIcon));
			return [
				h.div
					.class(
						phone
							? 'flex shrink-0 items-center justify-center gap-2 px-12 py-4'
							: 'flex shrink-0 items-center gap-2 py-3 pr-2 pl-4'
					)
					.children(heading, badges, close),
				rows,
				foot
			];
		};
		const onEmit = {
			RequestedOpen: () => undefined,
			RequestedClose: () => onClose,
			Settled: () => undefined
		};
		return phone
			? Drawer(h, {
					key: `card ${entry.id}`,
					props: { open: true },
					onEmit: { ...onEmit, Snapped: () => undefined },
					view: (drawer) =>
						DrawerContent(h, drawer, { class: 'relative' }).children(
							DrawerHandle(h),
							contents(drawer)
						)
				})
			: Popover(h, {
					key: `card ${anchor}`,
					props: {
						open: true,
						triggerId: anchor,
						side: 'inline-end',
						align: 'start',
						sideOffset: 8,
						collisionPadding: 8
					},
					onEmit,
					view: (popover) =>
						PopoverContent(h, popover, {
							class: 'w-84 overflow-hidden rounded-lg',
							hidesWithAnchor: true
						}).children(contents(popover))
				});
	};
};
