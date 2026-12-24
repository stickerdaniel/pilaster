import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Router, Subscription, UiSchema, type Component, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Alert, AlertDescription, AlertTitle } from '../shadcn/alert.ts';
import { Button } from '../shadcn/button.ts';
import { AlertDialog, Dialog, DialogContent, type DialogParts } from '../shadcn/dialog.ts';
import { Drawer, DrawerContent, DrawerHandle } from '../shadcn/drawer.ts';
import { CircleAlertIcon, Icon, XIcon } from '../shadcn/icon.ts';
import { cn } from '../shadcn/utils.ts';
import { Run } from './run.ts';

const SurfaceMessage = UiSchema.TaggedEnum({
	Opened: {},
	ChangedPhone: { phone: Schema.Boolean },
	ChangedWide: { wide: Schema.Boolean },
	RequestedLeave: { attempt: Schema.NullOr(Router.Attempt) },
	ClickedKeep: {},
	ClickedDiscard: {},
	ClickedSubmit: {},
	WaitedForAnswer: {},
	SettledClosed: {}
});
type SurfaceMessage = typeof SurfaceMessage.Type;
type Contents = View.Children<SurfaceMessage, never>;

const SurfaceEvents = UiSchema.TaggedEnum({ Submitted: {}, Closed: {}, Settled: {} });

const SurfaceProps = Schema.Struct({
	open: Schema.Boolean,
	shape: Schema.Literals(['dialog', 'panel']),
	docks: Schema.Boolean,
	title: Schema.String,
	text: Schema.String,
	submit: Schema.String,
	dismiss: Schema.String,
	danger: Schema.Boolean,
	dirty: Schema.Boolean,
	run: Run
});

const SurfaceModel = Schema.Struct({
	phone: Schema.Boolean,
	wide: Schema.Boolean,
	late: Schema.Boolean,
	leaving: Schema.NullOr(Schema.Struct({ attempt: Schema.NullOr(Router.Attempt) })),
	released: Schema.Boolean
});

const leave = (
	$: Component.Update<
		typeof SurfaceModel.Type,
		SurfaceMessage,
		typeof SurfaceEvents.Type,
		typeof SurfaceProps.Type
	>,
	attempt: Router.Attempt | null
) => {
	const left = $.set({ ...$.model, leaving: null, released: true }).emit(SurfaceEvents.Closed());
	return attempt ? left.run(Router.Retry.make({ attempt }).pipe(Command.asNoop)) : left;
};

const noticeOf = (h: Html.H<SurfaceMessage>, run: Run, late: boolean): Contents[number] => {
	const alert = (variant: 'default' | 'destructive', title: string, text: string) =>
		h.div
			.class('shrink-0 px-4 pb-4')
			.children(
				Alert(h, { variant }).children(
					Icon(h, CircleAlertIcon),
					AlertTitle(h).children(title),
					AlertDescription(h).children(text)
				)
			);
	return Run.match(run, {
		Idle: () => null,
		Sending: () => late && alert('default', 'No answer yet', 'Sending it again.'),
		Refused: ({ title, reason }) => alert('destructive', title, reason),
		Unanswered: () =>
			alert(
				'default',
				'No answer from the server',
				'It may or may not be saved. You can safely send it again, it counts once.'
			)
	});
};

export const Surface = Html.component({
	name: 'Surface',
	props: SurfaceProps,
	model: SurfaceModel,
	message: SurfaceMessage,
	events: SurfaceEvents,
	slots: ['status', 'body'],
	restore: false
}).make({
	init: () => ({ phone: false, wide: true, late: false, leaving: null, released: false }),
	onPropsChange: ({ open }, previous) =>
		open && !previous.open ? SurfaceMessage.Opened() : undefined,
	update: {
		Opened: ($) => $.set({ ...$.model, leaving: null, released: false }),
		ChangedPhone: ($, { phone }) => $.set({ ...$.model, phone }),
		ChangedWide: ($, { wide }) => $.set({ ...$.model, wide }),
		RequestedLeave: ($, { attempt }) => {
			if ($.props.run._tag === 'Sending') return $.model;
			if ($.props.dirty) return $.set({ ...$.model, leaving: { attempt } });
			return leave($, attempt);
		},
		ClickedKeep: ($) => $.set({ ...$.model, leaving: null }),
		ClickedDiscard: ($) => leave($, $.model.leaving?.attempt ?? null),
		ClickedSubmit: ($) => $.set({ ...$.model, late: false }).emit(SurfaceEvents.Submitted()),
		WaitedForAnswer: ($) => $.set({ ...$.model, late: true }),
		SettledClosed: ($) => $.emit(SurfaceEvents.Settled())
	},
	subscriptions: ({ props: { open, dirty, run }, model: { released } }) => [
		HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
			SurfaceMessage.ChangedPhone({ phone })
		),
		HtmlSubscription.onMediaQuery('(width >= 80rem)', (wide) =>
			SurfaceMessage.ChangedWide({ wide })
		),
		open &&
			!released &&
			(dirty || run._tag === 'Sending') &&
			Router.blocked('surface', (attempt) => SurfaceMessage.RequestedLeave({ attempt })),
		run._tag === 'Sending' &&
			Subscription.make('late', [], () =>
				Stream.fromEffect(Effect.as(Effect.sleep('2 seconds'), SurfaceMessage.WaitedForAnswer()))
			)
	],
	view: (h, { phone, wide, late, leaving }) => {
		const { open, shape, docks, title, text, run } = h.props;
		const sending = run._tag === 'Sending';
		const refused = run._tag === 'Refused';
		const frame = phone ? 'sheet' : shape === 'panel' && docks && wide ? 'docked' : shape;
		const panel = frame === 'panel' || frame === 'docked';
		const events = {
			RequestedOpen: () => undefined,
			RequestedClose: () => SurfaceMessage.RequestedLeave({ attempt: null }),
			Settled: ({ open }: { readonly open: boolean }) =>
				open ? undefined : SurfaceMessage.SettledClosed()
		};

		const discard = AlertDialog(h, {
			key: 'discard',
			props: { open: leaving !== null, forceRenderBackdrop: true },
			onEmit: {
				...events,
				RequestedClose: () => SurfaceMessage.ClickedKeep(),
				Settled: () => undefined
			},
			view: (question) =>
				DialogContent(h, question, { shape: 'dialog', class: 'gap-6 p-6' }).children(
					h.div
						.class('flex flex-col gap-2')
						.children(
							question
								.title(h.h2.class('text-base font-medium'))
								.children('Discard what you typed?'),
							question
								.description(h.p.class('text-pretty text-muted-foreground'))
								.children('It is not saved and cannot be restored.')
						),
					h.div.class('flex flex-wrap-reverse justify-end gap-2 max-md:*:flex-1').children(
						Button(h, {
							variant: 'outline',
							size: 'default',
							element: question.initialFocus(question.close(h.button))
						}).children('Keep editing'),
						Button(h, {
							variant: 'destructive',
							size: 'default',
							onPress: SurfaceMessage.ClickedDiscard()
						}).children('Discard')
					)
				)
		});

		const content = (parts: Pick<DialogParts, 'title' | 'description' | 'close'>): Contents => [
			frame === 'sheet' && DrawerHandle(h),
			h.div
				.class(cn('flex shrink-0 flex-col gap-2 p-4', frame === 'sheet' && 'gap-1.5 text-center'))
				.children(
					h.div
						.class(
							cn(
								'flex flex-wrap items-center gap-x-2 gap-y-1',
								frame === 'sheet' ? 'justify-center' : 'pr-8'
							)
						)
						.children(
							parts.title(h.h2.class('text-sm font-medium')).children(title),
							h.slots.status
						),
					parts.description(h.p.class('text-pretty text-muted-foreground')).children(text)
				),
			h.div.class('min-h-0 overflow-y-auto px-4 pt-1 pb-5 empty:hidden').children(h.slots.body),
			noticeOf(h, run, late),
			h.div
				.class(
					cn(
						'flex shrink-0 flex-wrap-reverse gap-2 p-4',
						panel ? 'pt-0' : 'border-t bg-muted/50',
						frame === 'dialog' ? 'justify-end' : '*:flex-1'
					)
				)
				.children(
					Button(h, {
						variant: 'outline',
						size: 'default',
						element: parts.close(h.button),
						props: { disabled: sending }
					}).children(refused ? 'Close' : h.props.dismiss),
					!refused &&
						Button(h, {
							variant: h.props.danger ? 'destructive' : 'default',
							size: 'default',
							props: { disabled: sending, focusableWhenDisabled: true },
							onPress: SurfaceMessage.ClickedSubmit()
						})
							.attr('aria-busy', sending ? 'true' : undefined)
							.children(run._tag === 'Unanswered' ? 'Send again' : h.props.submit)
				),
			frame !== 'sheet' &&
				Button(h, {
					variant: 'ghost',
					size: 'icon-sm',
					class: cn('absolute right-2', panel ? 'top-3 right-3' : 'top-2.5'),
					element: parts.close(h.button),
					props: { disabled: sending }
				})
					.attr('aria-label', 'Close')
					.children(Icon(h, XIcon)),
			discard
		];

		return frame === 'sheet'
			? Drawer(h, {
					key: 'sheet',
					props: { open, virtualKeyboard: true },
					onEmit: { ...events, Snapped: () => undefined },
					view: (drawer) => DrawerContent(h, drawer).children(content(drawer))
				})
			: Dialog(h, {
					key: 'dialog',
					props: {
						open,
						topLayer: frame !== 'docked',
						disablePointerDismissal: frame === 'docked'
					},
					onEmit: events,
					view: (dialog) => DialogContent(h, dialog, { shape: frame }).children(content(dialog))
				});
	}
});
