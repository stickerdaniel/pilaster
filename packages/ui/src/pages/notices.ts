import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Query, Subscription, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	CheckIcon,
	cn,
	Dialog,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	PopupPortal,
	Skeleton,
	XIcon
} from '#repo/components/internal';
import type { NoticeOpens, OwnRun } from '#repo/core/internal';
import { fullTime, isSameDay, pastDay, timeSince } from '#repo/fields/internal';
import { untilAnswered } from '../action/run.ts';
import { AskedForRun } from '../bell.ts';
import { Focus } from '../focus.ts';
import { MenuShape } from '../menu-rows.ts';
import { LateCalls, PanelUnread, ReadPulse, type Places } from '../resource/panel-queries.ts';
import { ownPageTo, routeTo } from './routes.ts';

const AT_ONCE = 1000;
const FIRST_ROWS = 50;
const A_DAY = 24 * 60 * 60_000;
const TITLE = 'Notices';

const Link = UiSchema.TaggedEnum({
	Page: { title: Schema.String, href: Schema.String },
	Run: { title: Schema.String, ...AskedForRun }
});
type Link = typeof Link.Type;

const Row = Schema.Struct({
	key: Schema.String,
	at: Schema.Number,
	text: Schema.String,
	isUnread: Schema.Boolean,
	link: Schema.NullOr(Link)
});
type Row = typeof Row.Type;

const Mark = Schema.Literals(['read', 'removed']);

class ReadNotices extends Query.Service<ReadNotices>()('ui/ReadNotices', {
	args: { person: Schema.String },
	success: Schema.Struct({ rows: Schema.Array(Row), asked: Schema.Number }),
	error: PanelUnread,
	staleTime: 0,
	idleTimeToLive: 0,
	refetchInterval: () => '30 seconds'
}) {}

const Marks = Schema.Struct({
	person: Schema.String,
	as: Mark,
	keys: Schema.Array(Schema.String)
});

class MarkNotices extends Command.Service<MarkNotices>()('ui/MarkNotices', {
	args: Marks.fields,
	success: Schema.Struct({ at: Schema.Number, isTaken: Schema.Boolean })
}) {}

const linkOf = (
	{ routes, desks, ownPages }: Places,
	person: string,
	runs: readonly OwnRun[],
	opens: NoticeOpens
): Link | null => {
	if ('run' in opens) {
		const run = runs.find(({ id }) => id === opens.run);
		if (!run) return null;
		const file = run.result?._tag === 'File' ? run.result.name : null;
		const title = file === null ? 'Show it in Your actions' : 'Download the file';
		return Link.Run({ title, id: run.id, file });
	}
	if ('page' in opens) {
		const page = ownPages.find(({ tag }) => tag === ownPageTo(opens.page)._tag);
		return page?.mayOpen(person)
			? Link.Page({ title: `Open ${page.title}`, href: page.href })
			: null;
	}
	const entry = desks.get(opens.resourceName)?.entry;
	if ('id' in opens) {
		const { resourceName, id } = opens;
		return entry?.mayOpen(person, 'record')
			? Link.Page({
					title: `Open the ${entry.resource.noun.one}`,
					href: routes.print(routeTo(resourceName, 'record', { id }))
				})
			: null;
	}
	const lens = entry?.lenses.find(({ resource }) => resource.lens?.lensId === opens.lens);
	return lens?.mayOpen(person, 'list')
		? Link.Page({ title: `Open ${lens.title}`, href: lens.listHref })
		: null;
};

const inPlace = Effect.context<LateCalls | Query.Cache>();

const reading = ({ person }: typeof ReadNotices.args.Type) =>
	Effect.gen(function* () {
		const { notices } = yield* LateCalls;
		if (!notices) return yield* new PanelUnread();
		const asked = yield* Clock.currentTimeMillis;
		const { runs, notices: told } = yield* Effect.mapError(notices.read, () => new PanelUnread());
		const list = told?.list;
		if (!list) return yield* new PanelUnread();
		return {
			asked,
			rows: list.map(({ opens, ...row }) => ({
				...row,
				link: opens ? linkOf(notices.places, person, runs, opens) : null
			}))
		};
	});

const marking = ({ person, as, keys }: typeof Marks.Type) =>
	Effect.gen(function* () {
		const { notices, whileSignedIn } = yield* LateCalls;
		const isTaken = yield* Effect.forEach(
			Arr.chunksOf(keys, AT_ONCE),
			(part) =>
				notices
					? whileSignedIn(
							untilAnswered(notices.mark(person, as, part, SecureRandom.uuidV4Unsafe()))
						)
					: Effect.void,
			{ discard: true }
		).pipe(Effect.isSuccess);
		const at = yield* Clock.currentTimeMillis;
		yield* Effect.andThen(ReadPulse.invalidate(), ReadNotices.invalidate());
		return { at, isTaken };
	}).pipe(Effect.forkDetach, Effect.flatMap(Fiber.join));

const late = Layer.mergeAll(
	ReadNotices.toLayer(
		Effect.map(inPlace, (context) => (args) => Effect.provideContext(reading(args), context))
	),
	MarkNotices.toLayer(
		Effect.map(inPlace, (context) => (args) => Effect.provideContext(marking(args), context))
	)
);

const Sent = Schema.Struct({
	turn: Schema.Int,
	as: Mark,
	keys: Schema.Array(Schema.String),
	at: Schema.NullOr(Schema.Number)
});
type Sent = typeof Sent.Type;

const Message = UiSchema.TaggedEnum({
	Closed: {},
	Changed: { open: Schema.Boolean },
	Settled: {},
	ToldCount: { unread: Schema.Int, at: Schema.NullOr(Schema.Number) },
	Marked: { as: Mark, keys: Schema.Array(Schema.String) },
	Answered: { turn: Schema.Int, at: Schema.Number, isTaken: Schema.Boolean },
	Followed: { key: Schema.String, run: Schema.NullOr(Schema.Struct(AskedForRun)) },
	AskedForMore: {}
});
const Events = UiSchema.TaggedEnum({
	Closed: {},
	Left: {},
	Counted: { unread: Schema.Int, at: Schema.NullOr(Schema.Number) },
	AskedForRun
});

const Heading = Html.ref('NoticesHeading', 'h2');
const Remove = Html.ref('RemoveNotice', 'button');

const rowsAfter = (
	{ rows, asked }: { readonly rows: readonly Row[]; readonly asked: number },
	sent: readonly Sent[]
) =>
	sent
		.filter(({ at }) => at === null || at >= asked)
		.reduce<readonly Row[]>((rows, { as, keys }) => {
			const marked = new Set(keys);
			return as === 'removed'
				? rows.filter(({ key }) => !marked.has(key))
				: rows.map((row) => (marked.has(row.key) ? { ...row, isUnread: false } : row));
		}, rows);

const unreadIn = (rows: readonly Row[]) => rows.filter(({ isUnread }) => isUnread);
const isGoing = (sent: readonly Sent[]) => sent.some(({ at }) => at === null);
const countOf = (answer: Parameters<typeof rowsAfter>[0], sent: readonly Sent[]) => ({
	unread: unreadIn(rowsAfter(answer, sent)).length,
	at: isGoing(sent) ? null : Math.max(answer.asked, ...sent.map(({ at }) => at ?? 0))
});
const keysOf = (rows: readonly Row[]) => rows.map(({ key }) => key);

const timeOf = (at: number, now: number) => {
	if (isSameDay(at, now)) return timeSince(at, now);
	return isSameDay(at, now - A_DAY) ? 'Yesterday' : pastDay(at, now);
};

const answerIn = ({
	notices
}: {
	readonly notices: AsyncResult.AsyncResult<typeof ReadNotices.success.Type, unknown>;
}) => Option.getOrUndefined(AsyncResult.value(notices));

export const NoticesPanel = Html.component({
	name: 'NoticesPanel',
	props: Schema.Struct({
		open: Schema.Boolean,
		popupId: Schema.String,
		person: Schema.String,
		shape: MenuShape
	}),
	model: Schema.Struct({
		asks: Schema.Boolean,
		sent: Schema.Array(Sent),
		turn: Schema.Int,
		lost: Schema.Boolean,
		shown: Schema.Int
	}),
	message: Message,
	events: Events,
	queries: {
		notices: {
			query: ReadNotices,
			args: ({ model: { asks, sent }, props: { person } }) =>
				asks || isGoing(sent) ? { person } : undefined
		}
	},
	restore: false
})
	.make({
		init: () => ({ asks: true, sent: [], turn: 0, lost: false, shown: FIRST_ROWS }),
		onPropsChange: ({ open }, before) =>
			open === before.open ? undefined : Message.Changed({ open }),
		update: ($, message) => {
			const { model } = $;
			const answer = answerIn($.queries);
			const rows = answer ? rowsAfter(answer, model.sent) : [];
			const mark = (as: Sent['as'], keys: readonly string[]) => {
				const turn = model.turn + 1;
				return $.set({
					...model,
					turn,
					lost: false,
					sent: [
						...model.sent.filter(({ at }) => at === null || !answer || at >= answer.asked),
						{ turn, as, keys, at: null }
					]
				}).run(
					MarkNotices.make({ person: $.props.person, as, keys }).pipe(
						Command.map(({ at, isTaken }) => Message.Answered({ turn, at, isTaken }))
					)
				);
			};
			return Message.match(message, {
				Closed: () => $.emit(Events.Closed()),
				Changed: ({ open }) =>
					$.set(open ? { ...model, asks: true, shown: FIRST_ROWS } : { ...model, lost: false }),
				Settled: () => ($.props.open ? model : $.set({ ...model, asks: false })),
				ToldCount: ({ unread, at }) => $.emit(Events.Counted({ unread, at })),
				Marked: ({ as, keys }) => {
					const marked = new Set(keys);
					const at = rows.findIndex(({ key }) => marked.has(key));
					const left = as === 'read' ? rows : rows.filter(({ key }) => !marked.has(key));
					const next = keys.length === 1 ? (left[at] ?? left.at(-1)) : undefined;
					const ref = next ? Remove.at(next.key) : Heading;
					return mark(as, keys).run(Focus.make({ ref }).pipe(Command.asNoop));
				},
				Answered: ({ turn, at, isTaken }) => {
					const sent = isTaken
						? model.sent.map((each) => (each.turn === turn ? { ...each, at } : each))
						: model.sent.filter((each) => each.turn !== turn);
					const next = $.set({ ...model, lost: model.lost || !isTaken, sent });
					return answer ? next.emit(Events.Counted(countOf(answer, sent))) : next;
				},
				Followed: ({ key, run }) => {
					const isUnread = rows.some((row) => row.key === key && row.isUnread);
					const next = isUnread ? mark('read', [key]) : $.set(model);
					return next.emit(run ? Events.AskedForRun(run) : Events.Left());
				},
				AskedForMore: () => $.set({ ...model, shown: model.shown + FIRST_ROWS })
			});
		},
		subscriptions: ({ model: { sent }, queries }) => {
			const answer = answerIn(queries);
			if (!answer) return [];
			const count = countOf(answer, sent);
			return [
				Subscription.make('count', [count.unread, count.at], () =>
					Stream.succeed(Message.ToldCount(count))
				)
			];
		},
		view: (h, { sent, lost, shown }) => {
			const { open, popupId, shape } = h.props;
			const isSheet = shape === 'sheet';
			const answer = answerIn(h.queries);
			const rows = answer ? rowsAfter(answer, sent) : [];
			const unread = unreadIn(rows);
			const read = rows.filter(({ isUnread }) => !isUnread);
			const act = cn('font-medium', isSheet && 'h-10');

			const all = (title: string, as: Sent['as'], marked: readonly Row[]) =>
				marked.length > 0 &&
				Button(h, {
					variant: 'ghost',
					size: 'sm',
					class: act,
					onPress: Message.Marked({ as, keys: keysOf(marked) })
				}).children(title);

			const one = (row: Row, title: string, as: Sent['as'], icon: typeof XIcon) =>
				Button(h, {
					variant: 'ghost',
					size: 'icon-sm',
					class: cn('text-muted-foreground', isSheet && 'size-10'),
					onPress: Message.Marked({ as, keys: [row.key] })
				})
					.attrs({
						'aria-label': title,
						title,
						'aria-describedby': `${popupId}-${encodeURIComponent(row.key)}`
					})
					.children(Icon(h, icon));

			const linkIn = ({ key, link }: Row) => {
				if (!link) return false;
				const look =
					'rounded-sm underline decoration-foreground/35 underline-offset-3 outline-hidden after:absolute after:inset-0 focus-visible:ring-3 focus-visible:ring-ring/50';
				return link._tag === 'Page'
					? h.a
							.class(look)
							.attr('href', link.href)
							.on('click', Message.Followed({ key, run: null }))
							.children(link.title)
					: h.button
							.class(look)
							.attr('type', 'button')
							.on('click', Message.Followed({ key, run: { id: link.id, file: link.file } }))
							.children(link.title);
			};

			const rowOf = (row: Row, now: number) =>
				h.li
					.key(row.key)
					.class(cn('flex gap-2.5 border-t pr-2 pl-4', isSheet ? 'pt-2 pb-3' : 'py-3'))
					.children(
						h.span
							.class(
								cn(
									'size-2 shrink-0 rounded-full',
									isSheet ? 'mt-3.5' : 'mt-1.5',
									row.isUnread && 'bg-primary'
								)
							)
							.children(row.isUnread && h.span.class('sr-only').children('Unread')),
						h.div.class(cn('relative min-w-0 flex-1', isSheet && 'pt-2')).children(
							h.p
								.id(`${popupId}-${encodeURIComponent(row.key)}`)
								.class(cn('text-pretty wrap-anywhere', row.isUnread && 'font-medium'))
								.children(row.text),
							linkIn(row),
							h.time
								.class('mt-0.5 block text-xs text-muted-foreground first-letter:uppercase')
								.attrs({
									datetime: new Date(row.at).toISOString(),
									title: fullTime(row.at)
								})
								.children(timeOf(row.at, now))
						),
						h.div
							.class(cn('flex shrink-0 justify-end', !isSheet && '-mt-1.5 h-5 w-16'))
							.children(
								row.isUnread && one(row, 'Mark as read', 'read', CheckIcon),
								one(row, 'Remove', 'removed', XIcon).ref(Remove.at(row.key))
							)
					);

			const text = 'border-t px-4 py-6 text-pretty text-muted-foreground';
			const contents = (
				title: (heading: ReturnType<typeof headingOf>) => View.Content<typeof Message.Type>
			) => [
				h.div
					.class(
						cn('flex shrink-0 items-center justify-between pr-2 pl-4', isSheet ? 'h-13' : 'h-14')
					)
					.children(title(headingOf()), all('Mark all as read', 'read', unread)),
				lost &&
					h.p
						.class('shrink-0 border-t px-4 py-3 text-pretty text-destructive-text')
						.attr('role', 'alert')
						.children('The server did not confirm your last change. Check the list and try again.'),
				!answer &&
					(AsyncResult.isFailure(h.queries.notices)
						? h.p
								.class(text)
								.attr('role', 'status')
								.children(
									'Your notices did not arrive. They will appear as soon as the server answers.'
								)
						: h.div.class('flex flex-col gap-3 border-t px-4 py-4').children(
								h.span.class('sr-only').attr('role', 'status').children('Loading your notices...'),
								['w-4/5', 'w-3/5', 'w-2/3'].map((width) => Skeleton(h, { class: `h-4 ${width}` }))
							)),
				answer && rows.length === 0 && h.p.class(text).children('You have no notices.'),
				answer &&
					rows.length > 0 &&
					h.div.class('min-h-0 flex-auto overflow-y-auto overscroll-contain').children(
						h.ul
							.attr('aria-label', TITLE)
							.children(rows.slice(0, shown).map((row) => rowOf(row, answer.asked))),
						rows.length > shown &&
							h.div.class('border-t px-1.25 py-1').children(
								Button(h, {
									variant: 'ghost',
									size: 'sm',
									class: act,
									onPress: Message.AskedForMore()
								}).children(`Show ${Math.min(FIRST_ROWS, rows.length - shown)} more`)
							)
					),
				read.length > 0 &&
					h.div
						.class('shrink-0 border-t px-1.25 py-1')
						.children(all('Remove all read', 'removed', read))
			];
			const headingOf = () =>
				h.h2
					.ref(Heading)
					.class('text-base font-semibold outline-hidden')
					.attr('tabindex', '-1')
					.children(
						TITLE,
						unread.length > 0 &&
							h.span
								.class('ml-2 text-sm font-normal text-muted-foreground tabular-nums')
								.children(`${unread.length} unread`)
					);
			const onEmit = {
				RequestedOpen: () => undefined,
				RequestedClose: () => Message.Closed(),
				Settled: () => Message.Settled()
			};
			if (isSheet)
				return Drawer(h, {
					key: 'sheet',
					props: { open, id: popupId, forceRenderBackdrop: true },
					onEmit: { ...onEmit, Snapped: () => undefined },
					view: (drawer) =>
						DrawerContent(h, drawer).children(
							DrawerHandle(h),
							contents((heading) => drawer.initialFocus(drawer.title(heading))),
							drawer.close(h.button).class('sr-only').attr('type', 'button').children('Close')
						)
				});
			return Dialog(h, {
				key: 'panel',
				props: { open, id: popupId, modal: false },
				onEmit,
				view: (dialog) =>
					PopupPortal(h, dialog, () => [
						dialog
							.popup(
								h.div.class(
									cn(
										'fixed top-3 z-50 flex max-h-[calc(100dvh-1.5rem)] w-100 flex-col overflow-hidden rounded-xl bg-background text-sm text-foreground shadow-lg ring-1 ring-foreground/10 outline-hidden transition-opacity duration-100 select-text data-ending-style:opacity-0 data-starting-style:opacity-0',
										shape === 'narrow' ? 'left-10' : 'left-70'
									)
								)
							)
							.attr('data-slot', 'notices')
							.children(contents((heading) => dialog.initialFocus(dialog.title(heading))))
					])
			});
		}
	})
	.pipe(Component.provide(late));
