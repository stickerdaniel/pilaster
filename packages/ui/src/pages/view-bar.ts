import * as Schema from 'effect/Schema';
import { Command, Component, Renderer, UiSchema } from 'effect/ui';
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
	ToastProvider,
	Trash2Icon
} from '#repo/components/internal';
import { SavedView } from '#repo/core/internal';
import { isLost, moveFocus, unlessLeft } from '../focus.ts';
import { popupFallback } from './fallbacks.ts';
import { Choice } from './person-store.ts';
import { Content, KeepView, Sent, viewSends } from './view-sending.ts';

export const TAB = SecureRandom.uuidV4Unsafe();

const ViewDialog = Component.lazy('ViewDialog', () =>
	import('./view-dialog.ts').then(({ ViewDialog }) => ViewDialog)
);

const Bar = Html.ref('ViewBar', 'div');

const FocusBar = Command.make('FocusViewBar', { args: { ref: Renderer.Ref } }, ({ ref }) =>
	unlessLeft(ref, (bar) => {
		if (isLost())
			moveFocus(bar.querySelector('button') ?? document.querySelector<HTMLElement>('main h1'));
	})
);

const Asked = Schema.Struct({
	open: Schema.Boolean,
	renames: Schema.Boolean,
	id: Schema.String,
	name: Schema.String
});

const Item = Schema.Literals(['rename', 'remove']);

const Arranged = { id: Schema.NullOr(Schema.String), choice: Choice };

const ViewMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	ChangedView: {},
	ToggledMenu: { open: Schema.Boolean },
	Picked: { item: Item },
	PressedNew: {},
	PressedSave: {},
	Answered: { id: Schema.String, name: Schema.String, sent: Sent },
	Kept: Arranged,
	Closed: {},
	Released: {},
	Settled: {}
});

const ViewEvents = UiSchema.TaggedEnum({ Arranged });

const FOOT = 'Only you will see this view.';
const TAP = 'max-md:-my-0.5 max-md:h-10';

const isItem = Schema.is(Item);

export const whyNot = (sent: Exclude<Sent, { readonly _tag: 'Done' }>) =>
	Sent.match(sent as Sent, {
		Done: () => '',
		Gone: () => 'It was removed on another device. "Save view" will keep it as a new one.',
		Taken: () => 'Another view of this list has the name.',
		Refused: ({ reason }) => reason,
		Unanswered: () => 'The server did not answer. Try again, it will count once.'
	});

export const ViewBar = Html.component({
	name: 'ViewBar',
	props: Schema.Struct({
		person: Schema.String,
		resource: Schema.String,
		lens: Schema.UndefinedOr(Schema.String),
		view: Schema.NullOr(SavedView),
		now: Content,
		isChanged: Schema.Boolean,
		isSet: Schema.Boolean,
		keeps: Schema.String
	}),
	model: Schema.Struct({
		phone: Schema.Boolean,
		menu: Schema.Boolean,
		sends: Schema.Boolean,
		asked: Schema.NullOr(Asked),
		kept: Schema.NullOr(Schema.Struct(Arranged)),
		settled: Schema.Boolean
	}),
	message: ViewMessage,
	events: ViewEvents,
	restore: false
})
	.make({
		init: () => ({
			phone: false,
			menu: false,
			sends: false,
			asked: null,
			kept: null,
			settled: false
		}),
		onPropsChange: ({ view }, previous) =>
			view?.id === previous.view?.id ? undefined : ViewMessage.ChangedView(),
		update: {
			ChangedPhone: ($, { phone }) => $.evolve({ phone: () => phone }),
			ChangedView: ($) =>
				$.model.asked?.open
					? $.model
					: $.evolve({ menu: () => false }).run(FocusBar.make({ ref: Bar }).pipe(Command.asNoop)),
			ToggledMenu: ($, { open }) => $.evolve({ menu: () => open }),
			PressedNew: ($) =>
				$.evolve({
					asked: () => ({ open: true, renames: false, id: SecureRandom.uuidV4Unsafe(), name: '' })
				}),
			Picked: ($, { item }) => {
				const { view } = $.props;
				const next = $.evolve({ menu: () => false });
				if (!view) return next;
				return item === 'rename'
					? next.evolve({
							asked: () => ({ open: true, renames: true, id: view.id, name: view.name })
						})
					: next.emit(
							ViewEvents.Arranged({
								id: null,
								choice: { removes: { id: view.id, tab: TAB, view } }
							})
						);
			},
			PressedSave: ($) => {
				const { person, view, now } = $.props;
				if (!view || $.model.sends) return $.model;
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
					return next.emit(ViewEvents.Arranged({ id, choice: { list, at } }));
				}
				const told = next.send(
					ToastProvider,
					failedToast(`view ${id}`, `${name} was not saved`, whyNot(sent))
				);
				return sent._tag === 'Gone'
					? told.emit(ViewEvents.Arranged({ id: null, choice: { list: sent.list, at: sent.at } }))
					: told;
			},
			Kept: ($, { id, choice }) =>
				$.evolve({
					asked: (asked) => asked && { ...asked, open: false },
					kept: () => ({ id, choice }),
					settled: () => false
				}),
			Released: ($) => {
				const { kept, settled } = $.model;
				if (!kept) return $.model;
				const next = $.evolve({
					asked: (asked) => (settled && !asked?.open ? null : asked),
					kept: () => null
				}).emit(ViewEvents.Arranged(kept));
				return settled ? next.run(FocusBar.make({ ref: Bar }).pipe(Command.asNoop)) : next;
			},
			Closed: ($) => $.evolve({ asked: (asked) => asked && { ...asked, open: false } }),
			Settled: ($) =>
				$.model.kept
					? $.evolve({ settled: () => true })
					: $.evolve({ asked: (asked) => (asked?.open ? asked : null) }).run(
							FocusBar.make({ ref: Bar }).pipe(Command.asNoop)
						)
		},
		subscriptions: () => [
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				ViewMessage.ChangedPhone({ phone })
			)
		],
		view: (h, { phone, menu, sends, asked }) => {
			const { person, resource, lens, view, now, isChanged, isSet, keeps } = h.props;
			const label = `View "${view?.name}"`;
			const outline = { variant: 'outline', size: 'default', class: TAP } as const;
			const sheetRow = (item: typeof Item.Type, name: string, icon: typeof PencilIcon) =>
				h.li
					.key(item)
					.class(cn(item === 'remove' && 'mt-2 border-t pt-2'))
					.children(
						h.button
							.class(
								cn(
									'flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
									item === 'remove' && 'text-destructive-text'
								)
							)
							.attr('type', 'button')
							.on('click', ViewMessage.Picked({ item }))
							.children(
								Icon(h, icon, cn('size-4', item !== 'remove' && 'text-muted-foreground')),
								name
							)
					);
			return h.div
				.ref(Bar)
				.class('flex shrink-0 items-center gap-2 empty:hidden')
				.children(
					!view &&
						isSet &&
						Button(h, { ...outline, onPress: ViewMessage.PressedNew() })
							.key('new')
							.children('Save view'),
					view &&
						isChanged && [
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
											{ value: 'rename', label: 'Rename', danger: false, icon: PencilIcon },
											{
												value: 'remove',
												label: 'Remove',
												danger: true,
												apart: true,
												icon: Trash2Icon
											},
											{
												value: 'foot',
												label: FOOT,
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
									h.ul
										.class('flex flex-col px-2 pt-2.5')
										.children(
											sheetRow('rename', 'Rename', PencilIcon),
											sheetRow('remove', 'Remove', Trash2Icon)
										),
									h.p.class('mt-2 border-t px-4 py-3 text-xs text-muted-foreground').children(FOOT)
								)
						}),
					asked &&
						ViewDialog(h, {
							key: 'dialog',
							props: {
								open: asked.open,
								person,
								id: asked.id,
								name: asked.name,
								resource,
								lens,
								content: asked.renames ? null : now,
								keeps
							},
							onEmit: {
								Kept: (kept) => ViewMessage.Kept(kept),
								Closed: () => ViewMessage.Closed(),
								Released: () => ViewMessage.Released(),
								Settled: () => ViewMessage.Settled()
							},
							fallback: ({ _tag }) => popupFallback(h, 'The form', _tag === 'Failure')
						})
				);
		}
	})
	.pipe(Component.provide(viewSends));
