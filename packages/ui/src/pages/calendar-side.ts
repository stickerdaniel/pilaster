import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	Button,
	CalendarDot,
	Checkbox,
	cn,
	Input,
	ItemDetail,
	SmallMonth
} from '#repo/components/internal';
import type { Room } from './calendar-rooms.ts';

export const SIDE = 'calendar-side';
const MANY = 10;

const detailed = <Msg>(h: Html.H<Msg>, name: string, detail: string) =>
	h.span
		.class('flex min-w-0 flex-col')
		.children(h.span.class('truncate').children(name), ItemDetail(h, detail).class('truncate'));

export interface Side<Msg> {
	readonly day: string;
	readonly month: string;
	readonly today: string;
	readonly shown: readonly string[];
	readonly initialFocus?: View.Part<string, [], never>;
	readonly onDay: (picked: { readonly day: string }) => Msg;
	readonly onMonth: (picked: { readonly month: string }) => Msg;
	readonly rooms:
		| {
				readonly title: string;
				readonly find: string;
				readonly all: readonly Room[];
				readonly found: readonly Room[];
				readonly text: string;
				readonly isTicked: (id: string) => boolean;
				readonly onToggle: (toggled: { readonly id: string }) => Msg;
				readonly onEvery: (picked: { readonly ticked: boolean }) => Msg;
				readonly onText: (typed: { readonly text: string }) => Msg;
		  }
		| undefined;
}

export const calendarSide = <Msg>(h: Html.H<Msg>, side: Side<NoInfer<Msg>>, phone: boolean) => {
	const { rooms } = side;
	const small = SmallMonth(h, {
		...(phone && { class: 'mx-auto w-70 [--cell-size:--spacing(10)] [--week-gap:--spacing(1)]' }),
		day: side.day,
		month: side.month,
		today: side.today,
		shown: side.shown,
		...(side.initialFocus && { initialFocus: side.initialFocus }),
		onDay: side.onDay,
		onMonth: side.onMonth
	});
	if (!rooms) return [small];
	const { all, found, isTicked } = rooms;
	const every = (ticked: boolean, name: string) =>
		Button(h, {
			variant: 'ghost',
			size: 'sm',
			class: 'h-7 px-2',
			onPress: rooms.onEvery({ ticked })
		})
			.key(name)
			.attr('aria-label', `${name} ${rooms.title.toLowerCase()}`)
			.children(name);
	return [
		small,
		h.section
			.key('rooms')
			.class(cn('flex min-h-0 flex-col', phone ? 'px-4' : 'flex-1'))
			.attr('aria-label', rooms.title)
			.children(
				h.div
					.class('flex min-h-9 shrink-0 items-center gap-1')
					.children(
						h.h2.class('mr-auto truncate font-medium').children(rooms.title),
						all.some(({ id }) => !isTicked(id)) && every(true, 'All'),
						all.some(({ id }) => isTicked(id)) && every(false, 'Clear')
					),
				all.length > MANY &&
					Input(h, {
						class: 'my-1 h-8 shrink-0 max-md:h-10',
						props: { value: rooms.text },
						onUpdate: ({ value }) => rooms.onText({ text: value })
					}).attrs({ type: 'search', 'aria-label': rooms.find, placeholder: rooms.find }),
				h.ul
					.class(
						cn(
							phone
								? 'grid grid-cols-2 gap-x-4'
								: '-mx-1 flex min-h-0 flex-col overflow-y-auto px-1 outline-hidden'
						)
					)
					.attr('tabindex', '-1')
					.children(
						found.map(({ id, name, detail, color }) => {
							const label = detail ? `${name}, ${detail}` : name;
							return h.li
								.key(id || 'none')
								.class(
									cn(
										'flex shrink-0 items-center gap-2 pr-0.5',
										phone ? 'min-h-10' : 'min-h-9',
										detail && 'py-1'
									)
								)
								.attr('title', label)
								.children(
									Checkbox(h, {
										key: id || 'none',
										label,
										...(detail && { word: detailed(h, name, detail) }),
										class: cn('min-w-0 flex-1 truncate', phone && 'min-h-10'),
										checked: isTicked(id),
										readonly: false,
										onToggle: () => rooms.onToggle({ id })
									}),
									CalendarDot(h, { color })
								);
						})
					),
				found.length === 0 &&
					all.length > 0 &&
					h.p.class('py-2 text-muted-foreground').children('Nothing found.')
			)
	];
};
