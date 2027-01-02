import type { Component } from 'effect/ui';
import { Form, type Popover as PopoverPrimitive } from 'effect/ui/kit';
import {
	Button,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	Popover,
	PopoverContent,
	SCROLL_RING,
	ScrollStop,
	XIcon
} from '#repo/components/internal';
import {
	discardOf,
	noticeOf,
	SurfaceForm,
	surfaceOf,
	SurfaceMessage,
	SurfaceTitle,
	type Contents
} from './surface.ts';

type Parts = Pick<Component.Headless.Parts<typeof PopoverPrimitive>, 'title' | 'close'>;

const TAP = 'max-md:h-10';
const SHEET = 'relative [@media(min-height:33rem)]:max-h-[min(100%,100dvh-17rem)]';

export const SmallSurface = surfaceOf((h, { placed, phone, leaving }) => {
	const { answered, anchor, dismiss, late, run, submit, title } = h.props;
	const open = h.props.open && placed;
	const isSending = run._tag === 'Sending';
	const isOver = run._tag === 'Refused' || answered;
	const props = { type: 'button', disabled: isSending, focusableWhenDisabled: true } as const;
	const onEmit = {
		RequestedOpen: () => undefined,
		RequestedClose: () => SurfaceMessage.RequestedLeave({ attempt: null }),
		Settled: ({ open }: { readonly open: boolean }) =>
			open ? undefined : SurfaceMessage.SettledClosed()
	};
	const buttons: Contents = isOver
		? [
				Button(h, {
					variant: 'outline',
					size: 'default',
					class: TAP,
					onPress: SurfaceMessage.RequestedLeave({ attempt: null })
				}).children(answered ? 'Close' : dismiss),
				answered && h.slots.copy
			]
		: [
				run._tag !== 'Unanswered' &&
					Button(h, {
						variant: 'outline',
						size: 'default',
						class: TAP,
						props,
						onPress: SurfaceMessage.ClickedSubmit({ keeps: true })
					}).children('More options'),
				Button(h, {
					variant: 'default',
					size: 'default',
					class: TAP,
					props: { ...props, type: 'submit' }
				})
					.attr('aria-busy', isSending ? 'true' : undefined)
					.children(run._tag === 'Unanswered' ? 'Send again' : submit)
			];
	const contents = (parts: Parts): Contents => [
		parts
			.title(
				h.h2
					.ref(SurfaceTitle)
					.class(cn('shrink-0 p-4 font-medium outline-hidden', phone && 'text-center'))
					.attr('tabindex', '-1')
			)
			.children(title),
		Form(h, {
			key: 'form',
			onEmit: { Submitted: () => SurfaceMessage.ClickedSubmit({ keeps: false }) },
			view: (form) =>
				form.root(h.form.ref(SurfaceForm).class('flex min-h-0 flex-auto flex-col')).children(
					h.div.class('shrink-0 px-4 pb-4 empty:hidden').children(h.slots.bar),
					h.div
						.class(cn('min-h-0 overflow-y-auto overscroll-contain px-4 pt-1 pb-4', SCROLL_RING))
						.onMount(ScrollStop({ name: title }))
						.children(h.slots.body),
					noticeOf(h, run, late, false),
					h.div
						.class(
							'flex shrink-0 items-center justify-end gap-2 border-t bg-muted/50 p-4 max-md:*:flex-1'
						)
						.attr('data-slot', 'footer')
						.children(buttons)
				)
		}),
		Button(h, {
			variant: 'ghost',
			size: 'icon-sm',
			class: cn('absolute', phone ? 'top-6.5 right-2 size-10' : 'top-3 right-3'),
			element: parts.close(h.button),
			props: { disabled: isSending }
		})
			.attr('aria-label', 'Close')
			.children(Icon(h, XIcon)),
		discardOf(h, leaving !== null)
	];
	return phone
		? Drawer(h, {
				key: 'sheet',
				props: { open, virtualKeyboard: true, finalFocus: false },
				onEmit: { ...onEmit, Snapped: () => undefined },
				view: (drawer) =>
					DrawerContent(h, drawer, { class: SHEET }).children(DrawerHandle(h), contents(drawer))
			})
		: Popover(h, {
				key: 'popover',
				props: {
					open,
					triggerId: anchor ?? null,
					modal: 'trap-focus',
					side: 'inline-end',
					align: 'center',
					sideOffset: 8,
					collisionPadding: 8,
					finalFocus: false
				},
				onEmit,
				view: (popover) =>
					PopoverContent(h, popover, {
						class: 'relative w-108 gap-0 overflow-hidden rounded-lg p-0'
					}).children(contents(popover))
			});
});
