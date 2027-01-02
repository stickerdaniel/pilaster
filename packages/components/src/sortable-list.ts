import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { SortableList, type SortableListAnnouncement } from 'effect/ui/kit';
import { SlideRows } from './slide-rows.ts';
import { buttonClass } from './shadcn/button.ts';
import { ChevronDownIcon, Icon } from './icon.ts';
import { ChevronUpIcon, GripVerticalIcon } from './order-icons.ts';
import type { TableBody, TableRow } from './shadcn/table.ts';
import { cn } from './shadcn/utils.ts';

export { SortableList };

type SortableListParts = Component.Headless.Parts<typeof SortableList>;

interface ClassOption {
	readonly class?: string;
}

export const SortableListContent = <Msg>(
	h: Html.H<Msg>,
	list: SortableListParts,
	options: ClassOption = {}
) =>
	list
		.list(h.ul.class(cn('relative isolate', options.class)))
		.attr('data-slot', 'sortable-list')
		.onMount(SlideRows());

export const SortableListItem = <Msg>(
	h: Html.H<Msg>,
	list: SortableListParts,
	{ id, ...options }: ClassOption & { readonly id: string }
) =>
	list
		.item({
			element: h.li.class(cn('bg-background', options.class)),
			id
		})
		.attr('data-slot', 'sortable-list-item');

export const SortableRows = <Msg>(
	list: SortableListParts,
	tbody: ReturnType<typeof TableBody<Msg>>
) => list.list(tbody).attr('data-slot', 'sortable-list').onMount(SlideRows());

export const SortableRow = <Msg>(
	list: SortableListParts,
	id: string,
	tr: ReturnType<typeof TableRow<Msg>>
) => list.item({ element: tr, id }).attr('data-slot', 'sortable-list-item');

const Grip = <Msg>(h: Html.H<Msg>, id: string) => Icon(h, GripVerticalIcon).key(id);

export const SortableListHandle = <Msg>(
	h: Html.H<Msg>,
	list: SortableListParts,
	{ id, label, ...options }: ClassOption & { readonly id: string; readonly label: string }
) =>
	list
		.handle({
			element: h.button.class(
				buttonClass({
					variant: 'ghost',
					size: 'icon',
					class: cn('text-muted-foreground', options.class)
				})
			),
			id
		})
		.attrs({ 'data-slot': 'sortable-list-handle', 'data-size': 'icon', 'aria-label': label })
		.children(h.lazy(Grip, id));

const PressHandle = Mount.make('PressHandle', {}, (steps: HTMLElement) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const listening = new AbortController();
				const { signal } = listening;
				const press = (key: string) => {
					const handle = steps
						.closest('[data-sortable-item]')
						?.querySelector<HTMLElement>('[data-sortable-handle]');
					if (key === 'Enter') return handle?.click();
					if (key === 'Escape') handle?.focus();
					handle?.dispatchEvent(
						new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
					);
				};
				steps.addEventListener(
					'click',
					({ target }) => {
						const step = target instanceof Element && target.closest<HTMLElement>('[data-key]');
						if (step && step.dataset['key']) press(step.dataset['key']);
					},
					{ signal }
				);
				steps.addEventListener(
					'keydown',
					(event) => {
						if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(event.key)) return;
						event.preventDefault();
						event.stopPropagation();
						press(event.key);
					},
					{ signal }
				);
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		),
		Component.noop
	)
);

export const SortableListSteps = <Msg>(
	h: Html.H<Msg>,
	list: SortableListParts,
	{
		id,
		up,
		down,
		putBack,
		placeHere,
		...options
	}: ClassOption & {
		readonly id: string;
		readonly up: string;
		readonly down: string;
		readonly putBack: string;
		readonly placeHere: string;
	}
) => {
	const step = (key: string, variant: 'default' | 'outline') =>
		h.button
			.class(buttonClass({ variant, size: 'default' }))
			.attrs({ type: 'button', 'data-key': key });
	return (
		list.moving?.id === id &&
		!list.dragging &&
		h.div
			.class(cn('flex flex-wrap gap-2', options.class))
			.attr('data-slot', 'sortable-list-steps')
			.onMount(PressHandle())
			.children(
				step('ArrowUp', 'outline').attr('aria-label', up).children(Icon(h, ChevronUpIcon)),
				step('ArrowDown', 'outline').attr('aria-label', down).children(Icon(h, ChevronDownIcon)),
				step('Escape', 'outline').children(putBack),
				step('Enter', 'default').children(placeHere)
			)
	);
};

export const SortableListStatus = <Msg>(
	h: Html.H<Msg>,
	list: SortableListParts,
	say: (announcement: SortableListAnnouncement) => string
) =>
	list
		.status(h.div.class('sr-only'))
		.attr('data-slot', 'sortable-list-status')
		.children(list.announcement ? say(list.announcement) : '');
