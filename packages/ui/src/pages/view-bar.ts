import * as Schema from 'effect/Schema';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import { Command, Component, Renderer, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import {
	Button,
	ChevronDownIcon,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	DropdownMenu,
	failedToast,
	Icon,
	PencilIcon,
	successToast,
	ToastProvider,
	Trash2Icon,
	UserIcon,
	UsersIcon
} from '#repo/components/internal';
import { SavedView, TeamView } from '#repo/core/internal';
import { isLost, moveFocus, unlessLeft } from '../focus.ts';
import { popupFallback } from './fallbacks.ts';
import { OPENED_VIEWS, TEAM, VIEWS } from './late-views.ts';
import { Columns, Kept, REMOVES } from './person-store.ts';
import { Line, mergedWith, Whole } from './view-merge.ts';
import { Content, isTwin, KeepView, Sent, viewSends } from './view-sending.ts';
import { MoveView, Shared, ShareView, viewShares, Moved } from './view-sharing.ts';
import { AnyView, isTeam, keyOf, savedOf } from './view-store.ts';
import { momentOf, nameOf, savedText } from './view-words.ts';

const ViewDialog = Component.lazy('ViewDialog', () =>
	import('./view-dialog.ts').then(({ ViewDialog }) => ViewDialog)
);

const ViewClash = Component.lazy('ViewClash', () =>
	import('./view-clash.ts').then(({ ViewClash }) => ViewClash)
);

const Bar = Html.ref('ViewBar', 'div');

const FocusBar = Command.make('FocusViewBar', { args: { ref: Renderer.Ref } }, ({ ref }) =>
	unlessLeft(ref, (bar) => {
		if (isLost())
			moveFocus(bar.querySelector('button') ?? document.querySelector<HTMLElement>('main h1'), {
				preventScroll: true
			});
	})
);

const Asked = Schema.Struct({
	open: Schema.Boolean,
	for: Schema.Literals(['new', 'rename', 'clash']),
	id: Schema.String,
	name: Schema.String
});

const Item = Schema.Literals(['rename', 'share', 'own', 'remove']);
type Item = typeof Item.Type;

export const Arranged = {
	id: Schema.NullOr(Schema.String),
	choices: Kept,
	shows: Schema.NullOr(Content)
};

const ViewMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	ChangedView: { isOther: Schema.Boolean, hadView: Schema.Boolean },
	WentBack: {},
	Remembered: { opened: Columns },
	ToggledMenu: { open: Schema.Boolean },
	Picked: { item: Item },
	PressedNew: {},
	PressedSave: {},
	Answered: { id: Schema.String, name: Schema.String, sent: Sent },
	SharedIt: {
		key: Schema.String,
		content: Content,
		others: Schema.NullOr(Schema.String),
		sent: Shared
	},
	MovedIt: { view: SavedView, to: Schema.Literals(['share', 'own']), moved: Moved },
	Kept: Arranged,
	Told: Arranged,
	AskedForNew: {},
	Closed: {},
	Released: {},
	Settled: {}
});

const ViewEvents = UiSchema.TaggedEnum({ Arranged });

const FOOT = 'Only you will see this view.';
const TAP = 'max-md:-my-0.5 max-md:h-10';

const UNANSWERED = 'The server did not answer. Try again, it will count once.';

const isItem = Schema.is(Item);

export const whyNot = (sent: Exclude<Sent, { readonly _tag: 'Done' }>) =>
	Sent.match(sent as Sent, {
		Done: () => '',
		Gone: () => 'It was removed on another device. "Save view" will keep it as a new one.',
		Taken: () => 'Another view of this list has the name.',
		Refused: ({ reason }) => reason,
		Unanswered: () => UNANSWERED
	});

export const whyNotShared = (sent: Shared) =>
	Shared.match(sent, {
		Done: () => '',
		Changed: ({ view }) =>
			view
				? `${nameOf(view)} changed it ${momentOf(view)}.`
				: 'Somebody removed it for everybody meanwhile.',
		Refused: ({ reason }) => reason,
		Unanswered: () => UNANSWERED
	});

const Merge = Schema.Struct({
	saved: Whole,
	mine: Whole,
	differences: Schema.Array(Line),
	isAsked: Schema.Boolean,
	hasMine: Schema.Boolean,
	hasTheirs: Schema.Boolean
});

const BarProps = Schema.Struct({
	person: Schema.String,
	resource: Schema.String,
	lens: Schema.UndefinedOr(Schema.String),
	title: Schema.String,
	view: Schema.NullOr(AnyView),
	now: Content,
	isChanged: Schema.Boolean,
	isSet: Schema.Boolean,
	keeps: Schema.String,
	gone: Schema.NullOr(Schema.String),
	mayShare: Schema.Boolean,
	team: Schema.Array(TeamView),
	remembers: Schema.NullOr(Columns),
	shared: Schema.NullOr(SavedView),
	shares: Content,
	merge: Schema.NullOr(Merge)
});

const BarModel = Schema.Struct({
	phone: Schema.Boolean,
	menu: Schema.Boolean,
	sends: Schema.Boolean,
	retries: Schema.Boolean,
	asked: Schema.NullOr(Asked),
	asksNew: Schema.Boolean,
	kept: Schema.NullOr(Schema.Struct(Arranged)),
	settled: Schema.Boolean,
	hadView: Schema.Boolean
});

type Step = Component.Update<
	typeof BarModel.Type,
	typeof ViewMessage.Type,
	typeof ViewEvents.Type,
	typeof BarProps.Type
>;

interface Choosable {
	readonly value: Item;
	readonly label: string;
	readonly hint?: string;
	readonly icon: typeof PencilIcon;
}

const FocusTheBar = FocusBar.make({ ref: Bar }).pipe(Command.asNoop);

const asking = ($: Step, asked: Omit<typeof Asked.Type, 'open'>) =>
	$.evolve({
		asked: () => ({ ...asked, open: true }),
		asksNew: () => false,
		menu: () => false,
		retries: () => false
	});
const askNew = ($: Step) =>
	asking($, { for: 'new', id: SecureRandom.uuidV4Unsafe(), name: $.props.gone ?? '' });

const versionOf = (view: AnyView | null) => (view && isTeam(view) ? view.version : null);

const saveForAll = ($: Step) => {
	const { view, merge, team } = $.props;
	const next = $.evolve({ retries: () => false, sends: () => false });
	if (!view || !merge || !isTeam(view) || merge.isAsked)
		return asking($, { for: 'clash', id: view?.id ?? '', name: view?.name ?? '' }).evolve({
			sends: () => false
		});
	const { saved, mine, differences, hasMine, hasTheirs } = merge;
	const taken = differences.flatMap(({ key, isMine }) => (isMine ? [key] : []));
	const content = mergedWith(saved, mine, taken);
	const key = keyOf(view);
	if (!hasMine) return next.emit(ViewEvents.Arranged({ id: key, choices: {}, shows: content }));
	return next.evolve({ sends: () => true }).run(
		ShareView.make({
			team,
			view: { ...savedOf(view), ...content },
			replaces: view.version
		}).pipe(
			Command.map((sent) =>
				ViewMessage.SharedIt({
					key,
					content,
					others: hasTheirs ? (view.savedBy ?? 'somebody else') : null,
					sent
				})
			)
		)
	);
};

const move = ($: Step, to: 'share' | 'own') => {
	const { person, view, shared, team } = $.props;
	const moving = to === 'share' ? shared : view && savedOf(view);
	const next = $.evolve({ menu: () => false });
	if (!view || !moving || $.model.sends) return next;
	if (to === 'share' && team.some((other) => isTwin(moving, other)))
		return next.send(
			ToastProvider,
			failedToast(
				`view ${view.id}`,
				`${view.name} was not shared`,
				'The team has another view of this name.'
			)
		);
	return next.evolve({ sends: () => true }).run(
		MoveView.make({
			person,
			team,
			view: moving,
			replaces: isTeam(view) ? view.version : null
		}).pipe(Command.map((moved) => ViewMessage.MovedIt({ view: moving, to, moved })))
	);
};

const moved = ($: Step, view: SavedView, to: 'share' | 'own', { own, all }: Moved) => {
	const { id, name } = view;
	const told = all?._tag === 'Done' || all?._tag === 'Changed' ? all : null;
	const choices = {
		...(own?._tag === 'Done' && { [VIEWS]: { list: own.list, at: own.at } }),
		...(told && { [TEAM]: { list: told.team, at: told.at } })
	};
	const [first, second] = to === 'share' ? [all, own] : [own, all];
	const isThere = first?._tag === 'Done';
	const next = $.evolve({ sends: () => false }).emit(
		ViewEvents.Arranged({
			id: isThere ? (to === 'share' ? `team.${id}` : id) : null,
			choices,
			shows: null
		})
	);
	const why = [
		...(own && own._tag !== 'Done' ? [whyNot(own)] : []),
		...(all && all._tag !== 'Done' ? [whyNotShared(all)] : [])
	].join(' ');
	const toast = `view ${id}`;
	if (!isThere)
		return next.send(
			ToastProvider,
			failedToast(toast, `${name} was not ${to === 'share' ? 'shared' : 'moved'}`, why)
		);
	if (second?._tag !== 'Done')
		return next.send(
			ToastProvider,
			to === 'share'
				? failedToast(toast, `${name} is in your own views too`, why)
				: failedToast(
						toast,
						`The team ${second?._tag === 'Unanswered' ? 'may still have' : 'still has'} ${name}`,
						`You have a copy of your own. ${why}`
					)
		);
	return next.send(
		ToastProvider,
		successToast(toast, `${name} is now ${to === 'share' ? 'for everybody' : 'only for you'}`)
	);
};

export const ViewBar = Html.component({
	name: 'ViewBar',
	props: BarProps,
	model: BarModel,
	message: ViewMessage,
	events: ViewEvents,
	restore: false
})
	.make({
		init: () => ({
			phone: false,
			menu: false,
			sends: false,
			retries: false,
			asked: null,
			asksNew: false,
			kept: null,
			settled: false,
			hadView: false
		}),
		onPropsChange: ({ view, isChanged }, { view: before, isChanged: wasChanged }) => {
			const isOther = (view && keyOf(view)) !== (before && keyOf(before));
			if (isOther || versionOf(view) !== versionOf(before))
				return ViewMessage.ChangedView({ isOther, hadView: before !== null });
			return view && wasChanged && !isChanged ? ViewMessage.WentBack() : undefined;
		},
		update: {
			ChangedPhone: ($, { phone }) => $.evolve({ phone: () => phone }),
			ChangedView: ($, { isOther, hadView }) => {
				if ($.model.retries) return saveForAll($);
				if ($.model.asked?.open || !isOther) return $.model;
				const next = $.evolve({ menu: () => false, hadView: () => true });
				return hadView || $.model.hadView ? next.run(FocusTheBar) : next;
			},
			WentBack: ($) => $.run(FocusTheBar),
			Remembered: ($, { opened }) =>
				$.emit(ViewEvents.Arranged({ id: null, choices: { [OPENED_VIEWS]: opened }, shows: null })),
			ToggledMenu: ($, { open }) => $.evolve({ menu: () => open }),
			PressedNew: ($) => askNew($),
			AskedForNew: ($) =>
				$.evolve({ asked: (asked) => asked && { ...asked, open: false }, asksNew: () => true }),
			Picked: ($, { item }) => {
				const { view } = $.props;
				if (!view) return $.evolve({ menu: () => false });
				if (item === 'rename') return asking($, { for: 'rename', id: view.id, name: view.name });
				return item === 'remove'
					? $.evolve({ menu: () => false }).emit(
							ViewEvents.Arranged({ id: null, choices: { [REMOVES]: { view } }, shows: null })
						)
					: move($, item);
			},
			PressedSave: ($) => {
				const { person, view, now } = $.props;
				if (!view || $.model.sends) return $.model;
				if (isTeam(view)) return saveForAll($);
				const { id, name, resource, lens } = view;
				return $.evolve({ sends: () => true }).run(
					KeepView.make({
						person,
						id,
						resource,
						lens,
						name: null,
						content: now,
						isNew: false
					}).pipe(Command.map((sent) => ViewMessage.Answered({ id, name, sent })))
				);
			},
			Answered: ($, { id, name, sent }) => {
				const next = $.evolve({ sends: () => false });
				if (sent._tag === 'Done') {
					const { list, at } = sent;
					return next.emit(
						ViewEvents.Arranged({ id, choices: { [VIEWS]: { list, at } }, shows: null })
					);
				}
				const told = next.send(
					ToastProvider,
					failedToast(`view ${id}`, `${name} was not saved`, whyNot(sent))
				);
				return sent._tag === 'Gone'
					? told.emit(
							ViewEvents.Arranged({
								id: null,
								choices: { [VIEWS]: { list: sent.list, at: sent.at } },
								shows: null
							})
						)
					: told;
			},
			SharedIt: ($, { key, content, others, sent }) => {
				const next = $.evolve({ sends: () => false });
				if (sent._tag === 'Refused' || sent._tag === 'Unanswered')
					return next.send(
						ToastProvider,
						failedToast(`view ${key}`, `${$.props.view?.name} was not saved`, whyNotShared(sent))
					);
				const choices = { [TEAM]: { list: sent.team, at: sent.at } };
				if (sent._tag === 'Changed') {
					const isKnown = versionOf(sent.view) === versionOf($.props.view);
					const told = ViewEvents.Arranged({ id: null, choices, shows: null });
					return isKnown
						? saveForAll($).emit(told)
						: next.evolve({ retries: () => true }).emit(told);
				}
				const kept = next.emit(ViewEvents.Arranged({ id: key, choices, shows: content }));
				return others === null
					? kept
					: kept.send(
							ToastProvider,
							successToast(`view ${key}`, `Saved. The change of ${others} is in it too.`)
						);
			},
			MovedIt: ($, { view, to, moved: answer }) => moved($, view, to, answer),
			Told: ($, { id, choices, shows }) => $.emit(ViewEvents.Arranged({ id, choices, shows })),
			Kept: ($, { id, choices, shows }) =>
				$.evolve({
					asked: (asked) => asked && { ...asked, open: false },
					kept: () => ({ id, choices, shows }),
					settled: () => false
				}),
			Released: ($) => {
				const { kept, settled } = $.model;
				if (!kept) return $.model;
				const next = $.evolve({
					asked: (asked) => (settled && !asked?.open ? null : asked),
					kept: () => null
				}).emit(ViewEvents.Arranged(kept));
				return settled ? next.run(FocusTheBar) : next;
			},
			Closed: ($) => $.evolve({ asked: (asked) => asked && { ...asked, open: false } }),
			Settled: ($) => {
				if ($.model.asksNew) return askNew($);
				return $.model.kept
					? $.evolve({ settled: () => true })
					: $.evolve({ asked: (asked) => (asked?.open ? asked : null) }).run(FocusTheBar);
			}
		},
		subscriptions: ({ props: { view, remembers } }) => [
			remembers &&
				view &&
				Subscription.make('opened', `${keyOf(view)} ${versionOf(view)}`, () =>
					Stream.make(ViewMessage.Remembered({ opened: remembers }))
				),
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				ViewMessage.ChangedPhone({ phone })
			)
		],
		view: (h, { phone, menu, sends, asked }) => {
			const { person, resource, lens, title, view, now, isChanged, isSet, keeps } = h.props;
			const { gone, mayShare, shared, shares, team, merge } = h.props;
			const label = `View "${view?.name}"`;
			const outline = { variant: 'outline', size: 'default', class: TAP } as const;
			const isOfAll = view !== null && isTeam(view);
			const mayChange = !isOfAll || view.mayChange;
			const foot = isOfAll ? savedText(view) : FOOT;
			const items: readonly Choosable[] = [
				{ value: 'rename' as const, label: 'Rename', icon: PencilIcon },
				isOfAll && {
					value: 'own' as const,
					label: 'Only for me',
					hint: 'The team will lose it.',
					icon: UserIcon
				},
				!isOfAll &&
					shared && {
						value: 'share' as const,
						label: 'For everybody',
						hint: `Everybody who can open ${title} will see it.`,
						icon: UsersIcon
					},
				{ value: 'remove' as const, label: 'Remove', icon: Trash2Icon }
			].filter((item) => typeof item === 'object' && item !== null);
			const sheetRow = ({ value, label: name, hint, icon }: Choosable) =>
				h.li
					.key(value)
					.class(cn(value === 'remove' && 'mt-2 border-t pt-2'))
					.children(
						h.button
							.class(
								cn(
									'flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
									value === 'remove' && 'text-destructive'
								)
							)
							.attr('type', 'button')
							.on('click', ViewMessage.Picked({ item: value }))
							.children(
								Icon(h, icon, cn('size-4', value !== 'remove' && 'text-muted-foreground')),
								h.span
									.class('flex flex-col')
									.children(
										name,
										hint && h.span.class('text-xs text-muted-foreground').children(hint)
									)
							)
					);
			const dialogOf = (asked: typeof Asked.Type) => {
				const onEmit = {
					Kept: (kept: typeof BarModel.Type.kept & object) => ViewMessage.Kept(kept),
					Closed: () => ViewMessage.Closed(),
					Released: () => ViewMessage.Released(),
					Settled: () => ViewMessage.Settled()
				};
				const fallback = ({ _tag }: { readonly _tag: string }) =>
					popupFallback(h, 'The form', _tag === 'Failure');
				return asked.for === 'clash'
					? ViewClash(h, {
							key: 'clash',
							props: {
								open: asked.open,
								view: isOfAll ? view : null,
								team,
								saved: merge?.saved ?? null,
								mine: merge?.mine ?? null,
								lines: merge?.differences ?? []
							},
							onEmit: {
								...onEmit,
								Told: (told) => ViewMessage.Told(told),
								AskedForNew: () => ViewMessage.AskedForNew()
							},
							fallback
						})
					: ViewDialog(h, {
							key: 'dialog',
							props: {
								open: asked.open,
								person,
								id: asked.id,
								name: asked.name,
								resource,
								lens,
								title,
								content: asked.for === 'rename' ? null : now,
								shares: mayShare && asked.for !== 'rename' ? shares : null,
								renames: isOfAll && asked.for === 'rename' ? view : null,
								team,
								keeps
							},
							onEmit,
							fallback
						});
			};
			return h.div
				.ref(Bar)
				.class('flex shrink-0 items-center gap-2 empty:hidden')
				.children(
					!view &&
						(isSet || gone !== null) &&
						Button(h, { ...outline, onPress: ViewMessage.PressedNew() })
							.key('new')
							.children(gone === null ? 'Save view' : 'Save as new'),
					view &&
						isChanged && [
							mayChange &&
								merge?.hasMine !== false &&
								Button(h, {
									...outline,
									props: { disabled: sends, focusableWhenDisabled: true },
									onPress: ViewMessage.PressedSave()
								})
									.key('save')
									.attr('aria-busy', sends ? 'true' : undefined)
									.children('Save'),
							Button(h, { ...outline, onPress: ViewMessage.PressedNew() })
								.key('copy')
								.children('Save as new')
						],
					view &&
						mayChange &&
						(phone
							? !isChanged &&
								Button(h, { ...outline, onPress: ViewMessage.ToggledMenu({ open: true }) })
									.key('sheet')
									.attrs({
										'aria-label': label,
										'aria-haspopup': 'dialog',
										'aria-expanded': menu ? 'true' : 'false'
									})
									.children('View', Icon(h, ChevronDownIcon))
							: DropdownMenu(h, {
									key: 'menu',
									props: {
										label,
										text: 'View',
										variant: 'outline',
										size: 'default',
										items: [
											...items.map((item) => {
												const danger = item.value === 'remove';
												return { ...item, danger, apart: danger };
											}),
											{
												value: 'foot',
												label: foot,
												danger: false,
												apart: true,
												closed: true,
												atFoot: true
											}
										]
									},
									onEmit: {
										Opened: () => undefined,
										Picked: ({ value }) =>
											isItem(value) ? ViewMessage.Picked({ item: value }) : undefined
									}
								})),
					view &&
						mayChange &&
						phone &&
						Drawer(h, {
							key: 'drawer',
							props: { open: menu },
							onEmit: {
								RequestedOpen: () => undefined,
								RequestedClose: () => ViewMessage.ToggledMenu({ open: false }),
								Settled: () => undefined,
								Snapped: () => undefined
							},
							view: (drawer) =>
								DrawerContent(h, drawer).children(
									DrawerHandle(h),
									drawer.title(h.h2.class('sr-only')).children(label),
									h.ul.class('flex flex-col px-2 pt-2.5').children(items.map(sheetRow)),
									h.p.class('mt-2 border-t px-4 py-3 text-xs text-muted-foreground').children(foot)
								)
						}),
					asked && dialogOf(asked)
				);
		}
	})
	.pipe(Component.provide(Layer.merge(viewSends, viewShares)));
