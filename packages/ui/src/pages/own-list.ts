import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import {
	Button,
	ChevronRightIcon,
	CircleAlertIcon,
	cn,
	Grid3x3Icon,
	Icon,
	XIcon
} from '#repo/components/internal';
import { MOST_PINS, pinsAfter, type DeskChange } from '#repo/core/internal';
import { Focus } from '../focus.ts';
import {
	Changed,
	gapIn,
	heightIn,
	isOpen,
	MenuLink,
	MenuShape,
	ROW,
	rowsOf
} from '../menu-rows.ts';
import { untilAnswered } from '../action/run.ts';
import { LateCalls, ReadPulse, ReadServed } from '../resource/panel-queries.ts';
import { idIn } from '../session/person.ts';
import { popupFallback } from './fallbacks.ts';
import {
	HEARD,
	listIn,
	OPENED,
	openedIn,
	PINS,
	RECENT,
	recentAfter,
	recentIn,
	REFUSAL,
	settledIn,
	unheardIn,
	unsentIn,
	unsentKeyOf,
	Why,
	type Unsent
} from './own-store.ts';
import { Kept, type Choice } from './person-store.ts';
import { waitingIn } from './waiting.ts';

const FIRST_GROUPS = 5;
const ALL = 'All resources';
const UNTIL_ITS_TAB_IS_GONE = '1 minute';
const Opener = Html.ref('AllResourcesOpener', 'button');

const REFUSED = {
	full: `A menu holds at most ${MOST_PINS} pins. Remove one first.`,
	lost: 'The server did not confirm a change to your pins. The menu shows what it has.'
};

const AllResources = Component.lazy('AllResources', () =>
	import('./all-resources.ts').then(({ AllResources }) => AllResources)
);
const SortPins = Component.lazy('SortPins', () =>
	import('./sort-pins.ts').then(({ SortPins }) => SortPins)
);

const LongMenuProps = Schema.Struct({
	shape: MenuShape,
	links: Schema.Array(MenuLink),
	person: Schema.String,
	stored: Kept,
	asks: Schema.UndefinedOr(ReadPulse.args)
});
type LongMenuProps = typeof LongMenuProps.Type;

const LongMenuMessage = UiSchema.TaggedEnum({
	Left: {},
	Named: { name: Schema.String },
	Unnamed: { name: Schema.String },
	ToggledAll: {},
	ClosedAll: {},
	SettledAll: {},
	ToggledSorting: {},
	ChangedPhone: { phone: Schema.Boolean },
	Heard: {},
	Closed: {},
	Came: { at: Schema.Number },
	ReadPins: { list: Schema.NullOr(Schema.Array(Schema.String)), asked: Schema.Number },
	Sent: {
		id: Schema.String,
		at: Schema.Number,
		gone: Schema.NullOr(Schema.String),
		why: Schema.NullOr(Why)
	},
	Moved: { entry: Schema.String, to: Schema.Int },
	Pinned: { entry: Schema.String, is: Schema.Boolean },
	Unpinned: { entry: Schema.String }
});

const LongMenuEvents = UiSchema.TaggedEnum({ Left: {}, ...Changed });

const dayOf = (at: number) => new Date(at).toDateString();

const TAB = SecureRandom.uuidV4Unsafe();

const isMine = ({ id, tab }: Unsent, left: readonly string[]) => tab === TAB || left.includes(id);
const nextOf = (unsent: readonly Unsent[], left: readonly string[]) =>
	unsent.find((step) => isMine(step, left)) ?? unsent[0];

const sending = (
	person: string,
	{ id, change, first }: Unsent,
	list: readonly string[] | null | undefined
) =>
	Effect.gen(function* () {
		const { arrange, isDeclared, whileSignedIn } = yield* LateCalls;
		const start: readonly DeskChange[] = first ? [{ _tag: 'StartPins', pins: first }] : [];
		const send = (commandId: string, ...before: readonly DeskChange[]) =>
			arrange
				? untilAnswered(arrange(idIn(person), [...start, ...before, change], commandId))
				: Effect.void;
		const gone = list?.find((entry) => !isDeclared(entry));
		const sent = yield* Effect.result(
			whileSignedIn(
				gone === undefined
					? Effect.as(send(id), null)
					: Effect.catchIf(
							Effect.as(send(id), null),
							({ _tag }) => _tag === 'Rejected',
							() => Effect.as(send(`${id}/gone`, { _tag: 'Unpin', entry: gone }), gone)
						)
			)
		);
		const at = yield* Clock.currentTimeMillis;
		yield* ReadPulse.invalidate();
		return LongMenuMessage.Sent({
			id,
			at,
			gone: Result.isSuccess(sent) ? sent.success : null,
			why: Result.isSuccess(sent) ? null : sent.failure._tag === 'Rejected' ? 'full' : 'lost'
		});
	});

const entriesIn = (links: readonly MenuLink[]) =>
	new Map(
		links.flatMap((link) => {
			const { entry, icon, group, lenses = [] } = link;
			return [link, ...lenses.map((lens) => ({ ...lens, icon, group }))].flatMap(
				(each): Array<[string, MenuLink]> => (entry === '' ? [] : [[each.entry, each]])
			);
		})
	);

const firstPins = (links: readonly MenuLink[]) => {
	const lists = links.filter(({ pinned }) => pinned !== undefined);
	const named = lists.filter(({ pinned }) => pinned);
	const firsts = [...Map.groupBy(lists, ({ group }) => group).values()].flatMap(([first]) =>
		first ? [first] : []
	);
	return (named.length > 0 ? named.slice(0, MOST_PINS) : firsts.slice(0, FIRST_GROUPS)).map(
		({ entry }) => entry
	);
};

const ownOf = ({ links, stored }: LongMenuProps, keeps: boolean | undefined) => {
	const entries = entriesIn(links);
	const first = firstPins(links);
	const list = listIn(stored);
	const kept = list === null || (list === undefined && keeps === false) ? first : list;
	const pins =
		kept &&
		unsentIn(stored)
			.reduce<readonly string[]>((pins, { change }) => pinsAfter(pins, change), kept)
			.filter((name) => entries.has(name));
	const recent = recentIn(stored, (name) => entries.has(name) && pins?.includes(name) === false);
	const open = links.find((link) => link.entry !== '' && isOpen(link));
	const lens = open?.lenses?.find(({ active }) => active);
	return { entries, first, kept, pins, recent, open, lens };
};

const keepsIn = ({
	served
}: {
	readonly served: AsyncResult.AsyncResult<{ readonly pins: boolean }, unknown>;
}) => Option.getOrUndefined(AsyncResult.value(served))?.pins;

export const LongMenu = Html.component({
	name: 'LongMenu',
	props: LongMenuProps,
	model: Schema.Struct({
		named: Schema.NullOr(Schema.String),
		all: Schema.NullOr(Schema.Struct({ open: Schema.Boolean })),
		sorts: Schema.Boolean,
		said: Schema.String,
		phone: Schema.Boolean,
		old: Schema.Boolean,
		left: Schema.Array(Schema.String)
	}),
	message: LongMenuMessage,
	events: LongMenuEvents,
	queries: {
		served: { query: ReadServed, args: () => ({}) },
		pulse: {
			query: ReadPulse,
			args: ({ model: { phone }, props: { shape, stored, asks }, queries: { served } }) => {
				if (!keepsIn({ served })) return undefined;
				if (asks) return asks;
				const isInSight = !phone || shape === 'sheet' || listIn(stored) === undefined;
				return isInSight ? { awaited: null, desk: true } : undefined;
			}
		}
	},
	restore: false
}).make({
	init: ({ props: { shape, stored } }) => ({
		named: null,
		all: null,
		sorts: false,
		said: '',
		phone: false,
		old: shape !== 'sheet' && unheardIn(stored) !== undefined,
		left: shape === 'sheet' ? [] : unsentIn(stored).map(({ id }) => id)
	}),
	update: ($, message) => {
		const { shape, stored } = $.props;
		const keeps = keepsIn($.queries);
		const { entries, first, kept, pins = [], recent, open, lens } = ownOf($.props, keeps);
		const unsent = unsentIn(stored);
		const refusal = unheardIn(stored);
		const heard = refusal ? [LongMenuEvents.Chose({ key: HEARD, choice: { id: refusal.id } })] : [];
		const choose = (choice: Choice) => LongMenuEvents.Chose({ key: PINS, choice });
		const drop = ({ id }: Unsent) => LongMenuEvents.Chose({ key: unsentKeyOf(id), choice: null });
		const arrange = (change: Unsent['change'], said = '') => {
			const going = nextOf(unsent, $.model.left);
			const isGoing = ({ id }: Unsent) => going?.id === id && isMine(going, $.model.left);
			const overtaken = unsent.filter(
				(step) => step.change.entry === change.entry && step.tab !== TAB && !isGoing(step)
			);
			const id = SecureRandom.uuidV4Unsafe();
			const step: Unsent = {
				id,
				tab: TAB,
				made: Math.max(Date.now(), (unsent.at(-1)?.made ?? 0) + 1),
				first: listIn(stored) ? null : first,
				change
			};
			return $.evolve({ said: () => said }).emit(
				...heard,
				...(keeps === false && kept
					? [choose({ list: pinsAfter(kept, change) })]
					: [...overtaken.map(drop), LongMenuEvents.Chose({ key: unsentKeyOf(id), choice: step })])
			);
		};
		return LongMenuMessage.match(message, {
			Left: () =>
				$.set({ ...$.model, all: $.model.all && { open: false } }).emit(LongMenuEvents.Left()),
			Named: ({ name }) => $.evolve({ named: () => name }),
			Unnamed: ({ name }) => $.evolve({ named: (named) => (named === name ? null : named) }),
			ToggledAll: () => $.evolve({ all: (all) => ({ open: !all?.open }) }),
			ClosedAll: () => $.evolve({ all: () => ({ open: false }) }),
			SettledAll: () => $.evolve({ all: (all) => (all?.open ? all : null) }),
			ToggledSorting: () => $.evolve({ sorts: (sorts) => !sorts }),
			Heard: () => $.set({ ...$.model, old: false }).emit(...heard),
			Closed: () =>
				$.emit(...heard).run(Focus.make({ ref: Opener.at(shape) }).pipe(Command.asNoop)),
			ChangedPhone: ({ phone }) => $.evolve({ phone: () => phone }),
			Came: ({ at }) => {
				if (!open) return $.model;
				const { entry } = open;
				const isPinned = pins.includes(entry) || (lens && pins.includes(lens.entry));
				return $.emit(
					...(dayOf(openedIn(stored, entry) ?? 0) === dayOf(at)
						? []
						: [LongMenuEvents.Chose({ key: OPENED, choice: { [entry]: at } })]),
					...(isPinned
						? []
						: [LongMenuEvents.Chose({ key: RECENT, choice: recentAfter(stored, entry, recent) })])
				);
			},
			ReadPins: ({ list, asked }) => $.emit(choose({ list, at: asked })),
			Sent: ({ id, at, gone, why }) => {
				const sent = unsent.find((step) => step.id === id);
				if (!sent) return $.model;
				return $.emit(
					why
						? LongMenuEvents.Chose({ key: REFUSAL, choice: { id, why } })
						: choose({
								at,
								...(kept && {
									list: pinsAfter(kept, sent.change).filter((name) => name !== gone)
								})
							}),
					drop(sent)
				);
			},
			Moved: ({ entry, to }) => {
				const at = pins.indexOf(entry);
				if (at < 0 || to < 0 || to >= pins.length || at === to) return $.model;
				const before = pins.toSpliced(at, 1)[to] ?? null;
				return arrange(
					{ _tag: 'Pin', entry, before },
					`${entries.get(entry)?.label}, number ${to + 1} of ${pins.length}`
				);
			},
			Pinned: ({ entry, is }) =>
				arrange(is ? { _tag: 'Pin', entry, before: null } : { _tag: 'Unpin', entry }),
			Unpinned: ({ entry }) => {
				const next = arrange({ _tag: 'Unpin', entry });
				return pins.length > 1
					? next
					: next.run(Focus.make({ ref: Opener.at(shape) }).pipe(Command.asNoop));
			}
		});
	},
	subscriptions: ({ model: { left, old }, props, queries }) => {
		const { person, shape, stored } = props;
		const { open, pins } = ownOf(props, keepsIn(queries));
		const answer = Option.getOrUndefined(AsyncResult.value(queries.pulse));
		const [list, settled] = [listIn(stored), settledIn(stored)];
		const next = nextOf(unsentIn(stored), left);
		return [
			old && Subscription.make('old', Stream.make(LongMenuMessage.Heard())),
			answer?.desk &&
				answer.asked >= settled &&
				Subscription.make('pins', [answer.asked, ...(answer.desk.pins ?? [null])], () =>
					Stream.make(
						LongMenuMessage.ReadPins({ list: answer.desk?.pins ?? null, asked: answer.asked })
					)
				),
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				LongMenuMessage.ChangedPhone({ phone })
			),
			...(shape === 'sheet'
				? []
				: [
						open &&
							pins &&
							Subscription.make('came', open.entry, () =>
								Stream.fromEffect(
									Effect.map(Clock.currentTimeMillis, (at) => LongMenuMessage.Came({ at }))
								)
							),
						next &&
							Subscription.make('send', next.id, () => {
								const send = sending(person, next, list);
								return Stream.fromEffect(
									isMine(next, left) ? send : Effect.delay(send, UNTIL_ITS_TAB_IS_GONE)
								);
							})
					])
		];
	},
	view: (h, { named, all, sorts, said, old }) => {
		const { shape, links, stored } = h.props;
		const { entries, pins, recent } = ownOf(h.props, keepsIn(h.queries));
		const refusal = unheardIn(stored);
		const refused = refusal && !old ? REFUSED[refusal.why] : null;
		const isNarrow = shape === 'narrow';
		const popupId = `all-resources-${shape}`;
		const isAllOpen = all?.open === true;
		const { row, tipped } = rowsOf(h, {
			shape,
			named,
			to: LongMenuMessage,
			onKey: (entry, { key, alt }) => {
				const by = { ArrowUp: -1, ArrowDown: 1 }[key];
				const at = pins?.indexOf(entry) ?? -1;
				return alt && by && at >= 0 ? LongMenuMessage.Moved({ entry, to: at + by }) : undefined;
			}
		});
		const drawn = (names: readonly string[]) =>
			names.flatMap((name) => {
				const link = entries.get(name);
				if (!link) return [];
				if (isOpen(link)) return [row(link)];
				const waiting = waitingIn(link);
				return [row({ ...link, lenses: [], views: [], ...(waiting > 0 && { waiting }) })];
			});
		const list = (name: string | undefined, rows: ReturnType<typeof drawn>) =>
			h.ul
				.class(cn('flex flex-col', gapIn(shape)))
				.attr('aria-label', name)
				.children(rows);
		const heading = (name: string) =>
			!isNarrow &&
			h.h2
				.class(
					cn(
						'flex items-center px-2 text-xs font-medium text-sidebar-foreground/70',
						heightIn(shape)
					)
				)
				.children(name);
		const part = cn('relative', isNarrow && 'border-t pt-2');
		const text = 'px-2 py-1 text-sm text-pretty text-muted-foreground';

		const opener = h.button
			.ref(Opener.at(shape))
			.class(cn(ROW, 'w-full text-left aria-expanded:bg-sidebar-accent', heightIn(shape)))
			.attrs({
				type: 'button',
				'aria-haspopup': 'dialog',
				'aria-expanded': isAllOpen ? 'true' : 'false',
				'aria-controls': isAllOpen ? popupId : undefined
			})
			.on('click', LongMenuMessage.ToggledAll())
			.children(
				Icon(h, Grid3x3Icon, 'size-4 shrink-0'),
				h.span.class(isNarrow ? 'sr-only' : 'min-w-0 flex-1 truncate').children(ALL),
				!isNarrow && Icon(h, ChevronRightIcon, 'size-4 shrink-0')
			);

		const pinned = pins ?? [];
		const plainPins = () => list('Pinned', drawn(pinned));

		return h.div.class('flex flex-1 flex-col gap-2').children(
			list(undefined, [
				...links.filter(({ entry }) => entry === '').map(row),
				isNarrow ? tipped(ALL, ALL, (trigger) => trigger(opener)) : h.li.key(ALL).children(opener)
			]),
			!pins &&
				AsyncResult.isFailure(h.queries.pulse) &&
				!isNarrow &&
				h.p
					.class(text)
					.attr('role', 'status')
					.children('Your pins did not arrive. They will appear as soon as the server answers.'),
			pins && [
				h.div
					.key('pinned')
					.class(part)
					.children(
						heading('Pinned'),
						!isNarrow &&
							pinned.length > 0 &&
							Button(h, {
								variant: 'ghost',
								size: 'sm',
								class: cn(
									'absolute top-0 right-0 px-2 text-xs text-sidebar-foreground/70',
									heightIn(shape)
								),
								onPress: LongMenuMessage.ToggledSorting()
							})
								.attr('aria-label', sorts ? 'Done with the pins' : 'Arrange the pins')
								.children(sorts ? 'Done' : 'Arrange'),
						refused &&
							h.div
								.class(cn('flex items-start justify-between', !isNarrow && 'pl-2'))
								.attr('role', 'alert')
								.children(
									h.p
										.class(isNarrow ? 'sr-only' : 'py-1 text-sm text-pretty text-muted-foreground')
										.children(refused),
									Button(h, {
										variant: 'ghost',
										size: 'icon-sm',
										class: cn(
											isNarrow ? 'text-destructive' : 'text-muted-foreground',
											shape === 'sheet' && 'size-10'
										),
										onPress: LongMenuMessage.Closed()
									})
										.attrs({
											'aria-label': 'Close the message',
											title: isNarrow ? refused : undefined
										})
										.children(Icon(h, isNarrow ? CircleAlertIcon : XIcon))
								),
						pinned.length === 0
							? !isNarrow && h.p.class(text).children('Pin what you need daily in "All resources".')
							: sorts && !isNarrow
								? SortPins(h, {
										key: 'sort',
										props: {
											isSheet: shape === 'sheet',
											pins: pinned.flatMap((name) => entries.get(name) ?? [])
										},
										onEmit: {
											Moved: (moved) => LongMenuMessage.Moved(moved),
											Unpinned: (unpinned) => LongMenuMessage.Unpinned(unpinned)
										},
										fallback: plainPins
									})
								: plainPins()
					),
				h.div
					.key('recent')
					.class(part)
					.children(
						heading('Recent'),
						recent.length > 0
							? list('Recent', drawn(recent))
							: !isNarrow && h.p.class(text).children('What you open will appear here.')
					)
			],
			h.div
				.class('sr-only')
				.attr('role', 'status')
				.children(refused ? '' : said),
			all &&
				AllResources(h, {
					key: 'all',
					props: {
						shape,
						popupId,
						open: isAllOpen,
						links: links.filter(({ entry }) => entry !== ''),
						pins,
						stored,
						note: refused
					},
					onEmit: {
						Left: () => LongMenuMessage.Left(),
						Closed: () => LongMenuMessage.ClosedAll(),
						Settled: () => LongMenuMessage.SettledAll(),
						Pinned: (pinned) => LongMenuMessage.Pinned(pinned)
					},
					fallback: ({ _tag }) => popupFallback(h, ALL, _tag === 'Failure')
				})
		);
	}
});
