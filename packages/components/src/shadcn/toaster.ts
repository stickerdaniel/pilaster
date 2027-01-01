import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { HoldPress } from '../hold-press.ts';
import { PopupsFirst } from '../popups-first.ts';
import { cn } from './utils.ts';
import { Button } from './button.ts';
import { CircleAlertIcon, CircleCheckIcon, Icon, XIcon } from './icon.ts';

export { ToastProvider };

export const successToast = (id: string, title: string, description?: string) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, type: 'success', ...(description && { description }) }
});

export const failedToast = (id: string, title: string, description: string) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, description, type: 'failed' }
});

export const waitingToast = (
	id: string,
	title: string,
	description: string,
	isSending: boolean
) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, description, type: isSending ? 'sending' : 'unanswered', timeout: 0 }
});

const UNDO = 'undo';
const UNDO_TIME = 10_000;
const SHORT_TIME = 5_000;

export const undoToast = (id: string, title: string) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, type: UNDO, timeout: UNDO_TIME }
});

const toastFor = (timeout: number) => (id: string, title: string, description?: string) => ({
	_tag: 'RequestedAdd' as const,
	toast: { ...successToast(id, title, description).toast, timeout }
});

export const lastingToast = toastFor(UNDO_TIME);
export const openToast = toastFor(0);

export const endsToast = (id: string) => ({
	_tag: 'RequestedUpdate' as const,
	id,
	timeout: SHORT_TIME
});

const OPENS = 'opens';
const MADE = 'made';

export const offersOpen = (id: string) => ({
	_tag: 'RequestedUpdate' as const,
	id,
	type: MADE,
	timeout: UNDO_TIME
});

export const stayedToast = (id: string, title: string, description: string, opens: boolean) => ({
	_tag: 'RequestedAdd' as const,
	toast: { id, title, description, type: opens ? OPENS : 'failed', timeout: 0 }
});

const isDone = (type = '') => ['success', UNDO, MADE].includes(type);

const TOAST = cn(
	'absolute right-0 bottom-0 h-(--height) w-full rounded-lg border bg-popover text-[13px] text-popover-foreground shadow-[0_4px_12px_rgba(0,0,0,0.1)] outline-hidden wrap-anywhere select-text focus-visible:ring-2 focus-visible:ring-ring',
	'z-[calc(1000-var(--toast-index))] [--gap:14px] [--height:var(--toast-frontmost-height,var(--toast-height))] data-expanded:h-(--toast-height)',
	'[transform:translateY(calc(var(--toast-index)*-1*var(--gap)))_scale(calc(1-var(--toast-index)*0.05))] data-expanded:[transform:translateY(calc(-1*var(--toast-offset-y)-var(--toast-index)*var(--gap)))]',
	'transition-[transform,opacity,height] duration-400 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:[transform:translateY(100%)] motion-safe:data-starting-style:[transform:translateY(100%)] motion-reduce:transition-none',
	'data-limited:pointer-events-none data-limited:opacity-0',
	'after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full'
);

export const Toaster = <Msg>(
	h: Html.H<Msg>,
	toaster: Component.Headless.Parts<typeof ToastProvider>,
	hasKey: boolean,
	onPress: (id: string) => NoInfer<Msg>
) =>
	toaster
		.viewport(
			h.div.class(
				cn(
					'fixed inset-auto right-4 bottom-30 m-0 w-[calc(100vw-2rem)] overflow-visible border-0 bg-transparent p-0 outline-hidden md:right-6 md:w-89',
					'md:[@media(min-height:59rem)]:bottom-4 md:[@media(min-height:59rem)]:[body:has([data-slot=dialog-content][data-open]_[data-slot=footer])_&]:bottom-20',
					'xl:[body:has([data-slot=footer].sticky)_&]:right-96',
					'[body:has([data-slot=drawer-content][data-open])_&]:top-24 [body:has([data-slot=drawer-content][data-open])_&]:bottom-auto',
					'md:[body:has([data-shape=dialog][data-open]):not(:has([data-shape=dialog][data-open]_:is(input,[role=combobox])))_&]:bottom-4',
					'data-aside:top-24! data-aside:bottom-auto!',
					'[body:has([data-slot=drawer-content][data-open])_&]:data-aside:top-auto! [body:has([data-slot=drawer-content][data-open])_&]:data-aside:bottom-4!'
				)
			)
		)
		.attr('data-slot', 'toaster')
		.onMount(PopupsFirst())
		.children(
			toaster.toasts.map((toast) =>
				toaster
					.root({ element: h.div.class(TOAST), toast })
					.attr('data-slot', 'toast')
					.children(
						toaster
							.content({
								element: h.div.class(
									'flex h-full items-center gap-1.5 p-4 transition-opacity duration-400 data-behind:opacity-0 data-expanded:opacity-100'
								),
								toast
							})
							.onMount(HoldPress())
							.children(
								Icon(
									h,
									isDone(toast.type) ? CircleCheckIcon : CircleAlertIcon,
									'mr-1 -ml-0.75 size-4 shrink-0'
								),
								h.div.class('min-w-0 flex-1').children(
									toaster
										.title({ element: h.div.class('leading-normal font-medium'), toast })
										.children(toast.title),
									toast.description &&
										toaster
											.description({
												element: h.div.class('leading-normal text-muted-foreground'),
												toast
											})
											.children(toast.description)
								),
								toast.type === UNDO &&
									Button(h, {
										variant: 'outline',
										size: 'sm',
										class: 'gap-2',
										element: toaster.action({ element: h.button, toast }),
										onPress: onPress(toast.id)
									})
										.key('undo')
										.attr('aria-keyshortcuts', hasKey ? 'Control+Z Meta+Z' : undefined)
										.children(
											'Undo',
											hasKey &&
												h.kbd
													.class(
														'font-sans text-xs font-normal text-muted-foreground max-md:hidden [body:has([data-typed])_&]:hidden'
													)
													.attr('aria-hidden', 'true')
													.children('Ctrl Z')
										),
								(toast.type === 'sending' || toast.type === 'unanswered') &&
									Button(h, {
										variant: 'outline',
										size: 'sm',
										element: toaster.action({ element: h.button, toast }),
										props: { disabled: toast.type === 'sending', focusableWhenDisabled: true },
										onPress: onPress(toast.id)
									})
										.key('again')
										.children('Try again'),
								(toast.type === OPENS || toast.type === MADE) &&
									Button(h, {
										variant: 'outline',
										size: 'sm',
										element:
											toast.type === MADE
												? toaster.close({ element: h.button, toast })
												: toaster.action({ element: h.button, toast }),
										onPress: onPress(toast.id)
									})
										.key('open')
										.children('Open'),
								['unanswered', 'failed', OPENS].includes(toast.type ?? '') &&
									Button(h, {
										variant: 'ghost',
										size: 'icon-sm',
										element: toaster.close({ element: h.button, toast })
									})
										.key('close')
										.attr('aria-label', 'Close')
										.children(Icon(h, XIcon))
							)
					)
			)
		);
