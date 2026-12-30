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
	Icon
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
import { popupFallback } from './fallbacks.ts';
import {
	listIn,
	OPENED,
	openedIn,
	PINS,
	RECENT,
	recentAfter,
	recentIn,
	Refusal,
	refusalIn,
	settledIn,
	unsentIn,
	type Unsent
} from './own-store.ts';
import { Kept, type Choice } from './person-store.ts';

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
	stored: Kept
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
	Came: { at: Schema.Number },
	ReadPins: { list: Schema.NullOr(Schema.Array(Schema.String)), asked: Schema.Number },
	Sent: {
		id: Schema.String,
		at: Schema.Number,
		refusal: Schema.NullOr(Refusal)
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
	{ id, change }: Unsent,
	list: readonly string[] | null | undefined,
	first: readonly string[]
) =>
	Effect.gen(function* () {
		const { arrange, isDeclared, whileSignedIn } = yield* LateCalls;
		const start: readonly DeskChange[] = list ? [] : [{ _tag: 'StartPins', pins: first }];
		const send = (...before: readonly DeskChange[]) =>
			arrange ? untilAnswered(arrange(person, [...start, ...before, change])) : Effect.void;
		const gone = list?.find((entry) => !isDeclared(entry));
		const sent = yield* Effect.result(
			whileSignedIn(
				gone === undefined
					? send()
					: Effect.catchIf(
							send(),
							({ _tag }) => _tag === 'Rejected',
							() => send({ _tag: 'Unpin', entry: gone })
						)
			)
		);
		const at = yield* Clock.currentTimeMillis;
		yield* ReadPulse.invalidate();
		const refusal = Result.isSuccess(sent)
			? null
			: { tab: TAB, why: sent.failure._tag === 'Rejected' ? ('full' as const) : ('lost' as const) };
		return LongMenuMessage.Sent({ id, at, refusal });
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
		left: Schema.Array(Schema.String)
	}),
	message: LongMenuMessage,
	events: LongMenuEvents,
	queries: {
		served: { query: ReadServed, args: () => ({}) },
		pulse: {
			query: ReadPulse,
			args: ({ model: { phone }, props: { shape, stored }, queries: { served } }) =>
				keepsIn({ served }) && (!phone || shape === 'sheet' || listIn(stored) === undefined)
					? { awaited: null, desk: true }
					: undefined
		}
	},
	restore: false
}).make({
	init: ({ props: { stored } }) => ({
		named: null,
		all: null,
		sorts: false,
		said: '',
		phone: false,
		left: unsentIn(stored).map(({ id }) => id)
	}),
	update: ($, message) => {
		const { shape, stored } = $.props;
		const keeps = keepsIn($.queries);
		const { entries, kept, pins = [], recent, open, lens } = ownOf($.props, keeps);
		const unsent = unsentIn(stored);
		const choose = (choice: Choice) => LongMenuEvents.Chose({ key: PINS, choice });
		const arrange = (change: Unsent['change'], said = '') => {
			const going = nextOf(unsent, $.model.left);
			const isGoing = ({ id }: Unsent) => going?.id === id && isMine(going, $.model.left);
			const others = unsent.filter((step) => step.change.entry !== change.entry || isGoing(step));
			const step = { id: SecureRandom.uuidV4Unsafe(), tab: TAB, change };
			return $.evolve({ said: () => said }).emit(
				choose({
					refusal: null,
					...(keeps === false && kept
						? { list: pinsAfter(kept, change) }
						: { unsent: [...others, step] })
				})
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
			Sent: ({ id, at, refusal }) => {
				const sent = unsent.find((step) => step.id === id);
				if (!sent) return $.model;
				return $.emit(
					choose({
						unsent: unsent.filter((step) => step !== sent),
						...(refusal ? { refusal } : { at, ...(kept && { list: pinsAfter(kept, sent.change) }) })
					})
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
	subscriptions: ({ model: { left }, props, queries }) => {
		const { person, shape, stored } = props;
		const { first, open, pins } = ownOf(props, keepsIn(queries));
		const answer = Option.getOrUndefined(AsyncResult.value(queries.pulse));
		const [list, settled] = [listIn(stored), settledIn(stored)];
		const next = nextOf(unsentIn(stored), left);
		return [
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
								const send = sending(person, next, list, first);
								return Stream.fromEffect(
									isMine(next, left) ? send : Effect.delay(send, UNTIL_ITS_TAB_IS_GONE)
								);
							})
					])
		];
	},
	view: (h, { named, all, sorts, said }) => {
		const { shape, links, stored } = h.props;
		const { entries, pins, recent } = ownOf(h.props, keepsIn(h.queries));
		const refusal = refusalIn(stored);
		const refused = refusal?.tab === TAB ? REFUSED[refusal.why] : null;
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
				return [row(isOpen(link) ? link : { ...link, lenses: [] })];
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
							(isNarrow
								? h.div
										.class('flex h-8 items-center justify-center text-destructive')
										.attrs({ role: 'alert', title: refused })
										.children(
											Icon(h, CircleAlertIcon, 'size-4'),
											h.span.class('sr-only').children(refused)
										)
								: h.p.class(text).attr('role', 'alert').children(refused)),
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
