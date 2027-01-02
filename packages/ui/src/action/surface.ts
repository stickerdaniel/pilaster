import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { Command, Router, Subscription, UiSchema, type Component, type View } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Form, FormFocusInvalid } from 'effect/ui/kit';
import {
	Alert,
	AlertDescription,
	AlertDialog,
	AlertTitle,
	Button,
	CircleAlertIcon,
	cn,
	Dialog,
	SurfaceContent,
	Icon,
	isInPlace,
	SCROLL_RING,
	ScrollStop,
	XIcon,
	type DialogParts
} from '#repo/components/internal';
import { WhoIsHere } from '#repo/core/internal';
import {
	FocusFirstClash,
	FocusInPlace,
	KeepFocusInSight,
	WatchBarHeight
} from '../focus-in-form.ts';
import { Focus } from '../focus.ts';
import { HEADING, PAGE } from '../pages/parts.ts';
import { whoEdits } from '../pages/who-edits.ts';
import { awaitsDrawer, lateDrawer, loadDrawer, NARROW } from './late-drawer.ts';
import { Run } from './run.ts';

export const SurfaceMessage = UiSchema.TaggedEnum({
	Placed: {},
	Opened: {},
	ChangedPhone: { phone: Schema.Boolean },
	BroughtDrawer: {},
	ChangedWide: { wide: Schema.Boolean },
	RequestedLeave: { attempt: Schema.NullOr(Router.Attempt) },
	ClickedKeep: {},
	ClickedDiscard: {},
	Discarded: { attempt: Schema.NullOr(Router.Attempt) },
	ClickedSubmit: { keeps: Schema.Boolean },
	ReceivedAnswer: {},
	ShowedAnswer: {},
	StartedToClose: {},
	Released: {},
	SettledClosed: {}
});
export type SurfaceMessage = typeof SurfaceMessage.Type;
export type Contents = View.Children<SurfaceMessage, Scope.Scope>;

const SurfaceEvents = UiSchema.TaggedEnum({
	Placed: {},
	Submitted: { keeps: Schema.Boolean },
	Asked: {},
	Closed: { leaving: Schema.Boolean },
	Released: {},
	Settled: {}
});

export const SurfaceForm = Html.ref('SurfaceForm', 'form');
export const SurfaceTitle = Html.ref('SurfaceTitle', 'h2');
const PageTitle = Html.ref('PageTitle', 'h1');

const SurfaceProps = Schema.Struct({
	open: Schema.Boolean,
	shape: Schema.Literals(['dialog', 'panel', 'page']),
	docks: Schema.Boolean,
	wide: Schema.Boolean,
	framed: Schema.Boolean,
	title: Schema.String,
	text: Schema.String,
	answered: Schema.Boolean,
	submit: Schema.String,
	keeps: Schema.Boolean,
	creates: Schema.optional(Schema.Boolean),
	dismiss: Schema.String,
	danger: Schema.Boolean,
	dirty: Schema.Boolean,
	saved: Schema.optional(Schema.Boolean),
	late: Schema.Boolean,
	waits: Schema.Boolean,
	holds: Schema.optional(Schema.Boolean),
	startsAt: Schema.optional(Schema.Literals(['submit', 'dismiss'])),
	roomy: Schema.optional(Schema.Boolean),
	offers: Schema.optional(Schema.Boolean),
	anchor: Schema.optional(Schema.String),
	nested: Schema.Boolean,
	who: Schema.NullOr(WhoIsHere),
	run: Run
});

const titleOf = ({ shape }: typeof SurfaceProps.Type) =>
	shape === 'page' ? PageTitle : SurfaceTitle;

type SurfaceParts = Pick<DialogParts, 'title' | 'description' | 'close' | 'initialFocus'>;

const SurfaceModel = Schema.Struct({
	placed: Schema.Boolean,
	phone: Schema.Boolean,
	drawer: Schema.Boolean,
	wide: Schema.Boolean,
	leaving: Schema.NullOr(Schema.Struct({ attempt: Schema.NullOr(Router.Attempt) })),
	released: Schema.Boolean,
	closing: Schema.Boolean
});

const BringDrawer = Command.make('BringDrawer', {}, () =>
	Effect.as(Effect.promise(loadDrawer), SurfaceMessage.BroughtDrawer())
);

const leave = (
	$: Component.Update<
		typeof SurfaceModel.Type,
		SurfaceMessage,
		typeof SurfaceEvents.Type,
		typeof SurfaceProps.Type
	>,
	attempt: Router.Attempt | null
) => {
	const left = $.set({ ...$.model, leaving: null, released: true }).emit(
		SurfaceEvents.Closed({ leaving: attempt !== null })
	);
	return attempt ? left.run(Router.Retry.make({ attempt }).pipe(Command.asNoop)) : left;
};

export const NO_ANSWER_YET = ['No answer yet', 'Sending it again.'] as const;
export const UNANSWERED = [
	'No answer from the server',
	'It may or may not be saved. You can safely send it again, it will count once.'
] as const;

export const noticeOf = (
	h: Html.H<SurfaceMessage>,
	run: Run,
	late: boolean,
	framed: boolean
): Contents[number] => {
	const alert = (variant: 'default' | 'destructive', title: string, text: string) =>
		h.div
			.class(framed ? 'basis-full' : 'shrink-0 px-4 pb-4')
			.children(
				Alert(h, { variant }).children(
					Icon(h, CircleAlertIcon),
					AlertTitle(h).children(title),
					AlertDescription(h).children(text)
				)
			);
	return Run.match(run, {
		Idle: () => null,
		Sending: () => late && alert('default', ...NO_ANSWER_YET),
		Lacking: ({ title, reason }) => alert('destructive', title, reason),
		Refused: ({ title, reason }) => alert('destructive', title, reason),
		Unanswered: () => alert('default', ...UNANSWERED)
	});
};

const Definition = Html.component({
	name: 'Surface',
	props: SurfaceProps,
	model: SurfaceModel,
	message: SurfaceMessage,
	events: SurfaceEvents,
	slots: ['status', 'bar', 'body', 'aside', 'copy'],
	restore: false
});

export const discardOf = Definition.fragment((h, isAsking: boolean) =>
	AlertDialog(h, {
		key: 'discard',
		props: { open: isAsking, forceRenderBackdrop: true },
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => SurfaceMessage.ClickedKeep(),
			Settled: () => undefined
		},
		view: (question) =>
			SurfaceContent(h, question, { shape: 'dialog', class: 'gap-6 p-6' }).children(
				h.div
					.class('flex flex-col gap-2')
					.children(
						question.title(h.h2.class('text-base font-medium')).children('Discard what you typed?'),
						question
							.description(h.p.class('text-pretty text-muted-foreground'))
							.children(
								h.props.run._tag === 'Unanswered'
									? 'It may or may not be saved, and it will be lost here.'
									: 'It is not saved and will be lost.'
							)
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
	})
);

export const surfaceOf = (
	view: ReturnType<typeof Definition.view<View.Content<SurfaceMessage, Scope.Scope>>>
) =>
	Definition.make({
		init: () => ({
			placed: false,
			phone: false,
			drawer: false,
			wide: true,
			leaving: null,
			released: false,
			closing: false
		}),
		onPropsChange: ({ open, answered, run }, previous) => {
			if (open !== previous.open)
				return open ? SurfaceMessage.Opened() : SurfaceMessage.StartedToClose();
			if (answered && !previous.answered) return SurfaceMessage.ShowedAnswer();
			return previous.run._tag === 'Sending' && run._tag === 'Idle'
				? SurfaceMessage.ReceivedAnswer()
				: undefined;
		},
		update: {
			Placed: ($) =>
				$.set({ ...$.model, placed: true, drawer: lateDrawer() !== undefined }).emit(
					SurfaceEvents.Placed()
				),
			Opened: ($) => $.set({ ...$.model, leaving: null, released: false, closing: false }),
			ChangedPhone: ($, { phone }) => {
				const drawer = lateDrawer() !== undefined;
				const next = $.set({ ...$.model, phone, drawer });
				return phone && !drawer ? next.run(BringDrawer.make({})) : next;
			},
			BroughtDrawer: ($) => $.set({ ...$.model, drawer: lateDrawer() !== undefined }),
			ChangedWide: ($, { wide }) => $.set({ ...$.model, wide }),
			RequestedLeave: ($, { attempt }) => {
				if ($.props.run._tag === 'Sending') return $.model;
				if ($.props.dirty)
					return $.set({ ...$.model, leaving: { attempt } }).emit(SurfaceEvents.Asked());
				return leave($, attempt);
			},
			ClickedKeep: ($) => $.set({ ...$.model, leaving: null }),
			ClickedDiscard: ($) => {
				if (!$.model.leaving) return $.model;
				const { attempt } = $.model.leaving;
				return $.set({ ...$.model, leaving: null }).run(
					FocusInPlace.make({ ref: titleOf($.props) }).pipe(
						Command.as(SurfaceMessage.Discarded({ attempt }))
					)
				);
			},
			Discarded: ($, { attempt }) => leave($, attempt),
			ClickedSubmit: ($, { keeps }) => {
				const { open, answered, holds, run } = $.props;
				if (!open || run._tag === 'Sending' || run._tag === 'Refused' || answered || holds)
					return $.model;
				return $.emit(SurfaceEvents.Submitted({ keeps }));
			},
			ReceivedAnswer: ($) =>
				$.run(FormFocusInvalid.make({ ref: SurfaceForm })).run(
					FocusFirstClash.make({ ref: SurfaceForm }).pipe(Command.asNoop)
				),
			ShowedAnswer: ($) => $.run(Focus.make({ ref: titleOf($.props) }).pipe(Command.asNoop)),
			StartedToClose: ($) => $.set({ ...$.model, closing: !$.props.nested }),
			Released: ($) => $.set({ ...$.model, closing: false }).emit(SurfaceEvents.Released()),
			SettledClosed: ($) => $.emit(SurfaceEvents.Settled())
		},
		subscriptions: ({
			props: { open, shape, keeps, creates, dirty, saved, run },
			model: { released, closing, leaving }
		}) => [
			HtmlSubscription.onMediaQuery(NARROW, (phone) => SurfaceMessage.ChangedPhone({ phone })),
			HtmlSubscription.onMediaQuery('(width >= 80rem)', (wide) =>
				SurfaceMessage.ChangedWide({ wide })
			),
			Subscription.make('placed', [], () =>
				awaitsDrawer()
					? Stream.fromEffect(Effect.as(Effect.promise(loadDrawer), SurfaceMessage.Placed()))
					: Stream.succeed(SurfaceMessage.Placed())
			),
			open &&
				!released &&
				!saved &&
				(dirty || run._tag === 'Sending') &&
				Router.blocked('surface', (attempt) => SurfaceMessage.RequestedLeave({ attempt })),
			open &&
				(keeps || creates) &&
				!leaving &&
				!released &&
				HtmlSubscription.shortcuts([
					{
						key: 's',
						mod: true,
						whileTyping: true,
						whileModal: shape !== 'page',
						message: SurfaceMessage.ClickedSubmit({ keeps })
					}
				]),
			closing &&
				Subscription.make('release', [], () =>
					Stream.fromEffect(
						Router.Router.use((router) =>
							Effect.yieldNow.pipe(
								Effect.repeat({ while: router.blocked }),
								Effect.as(SurfaceMessage.Released())
							)
						)
					)
				)
		],
		view
	});

export const Surface = surfaceOf((h, { placed, phone, drawer, wide, leaving }) => {
	const { shape, docks, framed, title, text, answered, late, holds, startsAt, run, who } = h.props;
	const open = h.props.open && placed;
	const sending = run._tag === 'Sending';
	const refused = run._tag === 'Refused';
	const paged = shape === 'page';
	const sheet = phone && drawer && !paged ? lateDrawer() : undefined;
	const beside = shape === 'panel' && docks && wide ? 'docked' : shape;
	const frame = sheet ? 'sheet' : beside;
	const panel = frame === 'panel' || frame === 'docked';
	const inBar = framed || paged;
	const told = who !== null && (who.count > 0 || who.editsElsewhere);
	const barred = frame === 'dialog' || frame === 'sheet' || inBar;
	const events = {
		RequestedOpen: () => undefined,
		RequestedClose: () => SurfaceMessage.RequestedLeave({ attempt: null }),
		Settled: ({ open }: { readonly open: boolean }) =>
			open ? undefined : SurfaceMessage.SettledClosed()
	};

	const form = (parts: SurfaceParts) => {
		const heading = parts
			.title(
				paged
					? h.h1.ref(PageTitle).class(HEADING).attr('tabindex', '-1')
					: h.h2
							.ref(SurfaceTitle)
							.class('text-sm font-medium outline-hidden')
							.attr('tabindex', '-1')
			)
			.children(title);
		const description =
			text !== '' &&
			parts.description(h.p.class('text-pretty text-muted-foreground')).children(text);
		const dismiss = Button(h, {
			variant: 'outline',
			size: 'default',
			element:
				startsAt === 'dismiss' ? parts.initialFocus(parts.close(h.button)) : parts.close(h.button),
			props: { disabled: sending }
		}).children(refused || (answered && !h.props.offers) ? 'Close' : h.props.dismiss);
		const keep = Button(h, {
			variant: 'outline',
			size: 'default',
			props: { type: 'button', disabled: sending, focusableWhenDisabled: true },
			onPress: SurfaceMessage.ClickedSubmit({ keeps: true })
		})
			.on('mousedown', () => undefined, { preventDefault: 'always' })
			.children('Save and keep editing');
		const submit = Button(h, {
			variant: h.props.danger ? 'destructive' : 'default',
			size: 'default',
			...(startsAt === 'submit' && { element: parts.initialFocus(h.button) }),
			props: { type: 'submit', disabled: sending || holds, focusableWhenDisabled: true }
		})
			.attr('aria-busy', sending || h.props.waits ? 'true' : undefined)
			.children(run._tag === 'Unanswered' ? 'Send again' : h.props.submit);
		const notice = noticeOf(h, run, late, inBar);
		const head = h.div
			.class(
				cn(
					'flex shrink-0 flex-col gap-2',
					!paged && 'p-4',
					frame === 'sheet' && 'gap-1.5 text-center',
					framed && panel && 'border-b py-4.5',
					who && 'gap-0',
					told && !paged && (panel ? 'py-2' : 'py-1.5')
				)
			)
			.children(
				h.div
					.class(
						cn(
							'flex flex-wrap items-center gap-x-2 gap-y-1',
							frame === 'sheet' ? 'justify-center' : !paged && 'pr-8'
						)
					)
					.children(heading, h.slots.status),
				who && whoEdits(h, who, paged ? 'paged' : frame === 'sheet' ? 'sheet' : 'form'),
				description
			);
		const box: Contents = [
			h.div
				.class(
					cn(
						'peer shrink-0 border-b empty:hidden',
						paged
							? 'sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-2 bg-background px-4 py-1.5 lg:px-6'
							: 'bg-muted/50 px-4 py-2.5'
					)
				)
				.attr('data-slot', 'bar')
				.onMount(WatchBarHeight())
				.children(h.slots.bar),
			h.div
				.class(
					paged
						? 'empty:hidden'
						: cn(
								'min-h-0 scroll-pt-14 has-[[role=toolbar]_:focus]:scroll-pt-0 overflow-y-auto overscroll-contain pb-5 pl-4 *:w-[calc(100cqw-2rem)] *:pt-1 peer-not-empty:*:pt-5 empty:hidden',
								framed && 'pb-6',
								framed && panel && 'flex-1 *:pt-5',
								SCROLL_RING
							)
				)
				.onMount(ScrollStop({ name: title }))
				.children(h.slots.body),
			!inBar && notice,
			h.div
				.class(
					cn(
						'flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 p-4',
						barred && 'border-t bg-muted/50',
						paged &&
							'sticky bottom-0 z-1 bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] lg:px-6',
						!barred && 'pt-0'
					)
				)
				.attr('data-slot', 'footer')
				.children(
					inBar && notice,
					!refused && h.slots.aside,
					h.div
						.class(
							cn(
								'flex flex-1 flex-wrap-reverse gap-2',
								frame === 'dialog' || (framed && frame === 'panel')
									? 'justify-end'
									: paged
										? 'justify-end max-md:basis-full max-md:*:flex-auto'
										: 'basis-full *:flex-1',
								h.props.roomy && frame === 'dialog' && 'ml-auto flex-none'
							)
						)
						.children(
							dismiss,
							!refused && h.props.keeps && !answered && keep,
							(answered || h.props.offers) && h.slots.copy,
							!answered && !refused && submit
						)
				)
		];
		return Form(h, {
			key: 'form',
			onEmit: { Submitted: () => SurfaceMessage.ClickedSubmit({ keeps: false }) },
			view: (form) =>
				form
					.root(
						h.form
							.ref(SurfaceForm)
							.class(cn('@container', paged ? PAGE : 'flex min-h-0 w-full flex-auto flex-col'))
					)
					.children(
						paged
							? [
									head,
									h.div
										.class(
											'overflow-clip rounded-md border max-[389px]:-mx-4 max-[389px]:rounded-none max-[389px]:border-x-0'
										)
										.onMount(KeepFocusInSight())
										.children(...box)
								]
							: [head, ...box]
					)
		});
	};

	const content = (parts: SurfaceParts): Contents => [
		sheet?.DrawerHandle(h),
		form(parts),
		frame !== 'sheet' &&
			!paged &&
			Button(h, {
				variant: 'ghost',
				size: 'icon-sm',
				class: cn('absolute right-2', panel ? 'top-3 right-3' : 'top-2.5'),
				element: parts.close(h.button),
				props: { disabled: sending }
			})
				.attr('aria-label', 'Close')
				.children(Icon(h, XIcon)),
		discardOf(h, leaving !== null)
	];

	return sheet
		? sheet.Drawer(h, {
				key: 'sheet',
				props: { open, virtualKeyboard: true },
				onEmit: { ...events, Snapped: () => undefined },
				view: (drawer) => sheet.DrawerContent(h, drawer).children(content(drawer))
			})
		: Dialog(h, {
				key: 'dialog',
				props: {
					open,
					topLayer: !isInPlace(beside),
					disablePointerDismissal: isInPlace(beside)
				},
				onEmit: events,
				view: (dialog) =>
					SurfaceContent(h, dialog, {
						shape: beside,
						...(paged && {
							class:
								'scroll-pt-[calc(var(--bar-height,0px)+3.5rem)] has-[[role=toolbar]_:focus]:scroll-pt-(--bar-height,0px) scroll-pb-32 max-md:scroll-pb-48'
						}),
						...(h.props.wide && !paged && { class: 'xl:max-w-4xl' }),
						...(h.props.roomy && { class: 'sm:max-w-lg' })
					}).children(content(dialog))
			});
});
