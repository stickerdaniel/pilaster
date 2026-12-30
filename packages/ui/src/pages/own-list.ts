import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, ChevronRightIcon, cn, Grid3x3Icon, Icon } from '#repo/components/internal';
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
import { readAt } from '../action/changes.ts';
import { untilAnswered } from '../action/run.ts';
import { LateCalls, ReadPulse, ReadServed } from '../resource/panel-queries.ts';
import { popupFallback } from './fallbacks.ts';
import {
	OPENED,
	openedIn,
	PINS,
	pinsIn,
	RECENT,
	recentAfter,
	recentIn,
	Refusal,
	refusalIn,
	settledIn,
	unsentIn,
	type Unsent
} from './own-store.ts';
import { Kept } from './person-store.ts';

const FIRST_GROUPS = 5;
const ALL = 'All resources';

const REFUSED = {
	full: 'A menu holds at most 30 pins. Remove one first.',
	lost: 'The server did not confirm your last change to the pins. The menu shows what it has.'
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
	Came: { at: Schema.Number },
	ReadPins: { list: Schema.NullOr(Schema.Array(Schema.String)) },
	Sent: {
		id: Schema.String,
		at: Schema.Number,
		refusal: Schema.NullOr(Refusal)
	},
	Moved: { entry: Schema.String, to: Schema.Int },
	Pinned: { entry: Schema.String, is: Schema.Boolean }
});

const LongMenuEvents = UiSchema.TaggedEnum({ Left: {}, ...Changed });

const dayOf = (at: number) => new Date(at).toDateString();

const TAB = SecureRandom.uuidV4Unsafe();

const sending = (person: string, { id, first, change }: Unsent) =>
	Effect.gen(function* () {
		const { arrange, pulse, whileSignedIn } = yield* LateCalls;
		const send = Effect.gen(function* () {
			if (!arrange || !pulse) return;
			const isFirst =
				first.length > 0 && (yield* untilAnswered(pulse({ desk: null }))).desk?.pins === null;
			const before = isFirst
				? first.map((entry) => ({ _tag: 'Pin' as const, entry, before: null }))
				: [];
			yield* untilAnswered(arrange(person, [...before, change]));
		});
		const sent = yield* Effect.result(whileSignedIn(send));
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
	return (named.length > 0 ? named : firsts.slice(0, FIRST_GROUPS)).map(({ entry }) => entry);
};

const ownOf = ({ links, stored }: LongMenuProps, keeps: boolean | undefined) => {
	const entries = entriesIn(links);
	const held = pinsIn(stored);
	const known = held === undefined && keeps === false ? null : held;
	const first = known === null ? firstPins(links) : [];
	const pins =
		known === undefined ? undefined : (known ?? first).filter((name) => entries.has(name));
	const recent = recentIn(stored, (name) => entries.has(name) && pins?.includes(name) === false);
	const open = links.find((link) => link.entry !== '' && isOpen(link));
	const lens = open?.lenses?.find(({ active }) => active);
	return { entries, first, pins, recent, open, lens };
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
		left: Schema.Array(Schema.String)
	}),
	message: LongMenuMessage,
	events: LongMenuEvents,
	queries: {
		served: { query: ReadServed, args: () => ({}) },
		pulse: {
			query: ReadPulse,
			args: ({ queries: { served } }) =>
				keepsIn({ served }) ? { awaited: null, desk: true } : undefined
		}
	},
	restore: false
}).make({
	init: ({ props: { stored } }) => ({
		named: null,
		all: null,
		sorts: false,
		said: '',
		left: unsentIn(stored).map(({ id }) => id)
	}),
	update: ($, message) => {
		const { stored } = $.props;
		const keeps = keepsIn($.queries);
		const { entries, first, pins = [], recent, open, lens } = ownOf($.props, keeps);
		const arrange = (change: Unsent['change'], list: readonly string[]) => {
			const step = { id: SecureRandom.uuidV4Unsafe(), tab: TAB, first, change };
			return $.emit(
				LongMenuEvents.Chose({
					key: PINS,
					choice: {
						list,
						refusal: null,
						...(keeps !== false && { unsent: [...unsentIn(stored), step] })
					}
				})
			);
		};
		const pin = (entry: string, before: string | null) => {
			const others = pins.filter((each) => each !== entry);
			const at = before === null ? others.length : others.indexOf(before);
			return arrange({ _tag: 'Pin', entry, before }, others.toSpliced(at, 0, entry));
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
			Came: ({ at }) => {
				if (!open) return $.model;
				const { entry } = open;
				const isKnown =
					recent.includes(entry) || pins.includes(entry) || (lens && pins.includes(lens.entry));
				return $.emit(
					...(dayOf(openedIn(stored, entry) ?? 0) === dayOf(at)
						? []
						: [LongMenuEvents.Chose({ key: OPENED, choice: { [entry]: at } })]),
					...(isKnown
						? []
						: [LongMenuEvents.Chose({ key: RECENT, choice: recentAfter(stored, entry) })])
				);
			},
			ReadPins: ({ list }) =>
				Equal.equals(list, pinsIn(stored))
					? $.model
					: $.emit(LongMenuEvents.Chose({ key: PINS, choice: { list } })),
			Sent: ({ id, at, refusal }) =>
				$.emit(
					LongMenuEvents.Chose({
						key: PINS,
						choice: {
							unsent: unsentIn(stored).filter((step) => step.id !== id),
							...(refusal ? { refusal } : { at })
						}
					})
				),
			Moved: ({ entry, to }) => {
				const at = pins.indexOf(entry);
				if (at < 0 || to < 0 || to >= pins.length || at === to) return $.model;
				const before = pins.toSpliced(at, 1)[to] ?? null;
				const said = `${entries.get(entry)?.label}, number ${to + 1} of ${pins.length}`;
				return pin(entry, before).evolve({ said: () => said });
			},
			Pinned: ({ entry, is }) =>
				is
					? pin(entry, null)
					: arrange(
							{ _tag: 'Unpin', entry },
							pins.filter((each) => each !== entry)
						)
		});
	},
	subscriptions: ({ model: { left }, props, queries }) => {
		if (props.shape === 'sheet') return [];
		const { person, stored } = props;
		const { pulse } = queries;
		const { open, pins } = ownOf(props, keepsIn(queries));
		const list = Option.getOrUndefined(AsyncResult.value(pulse))?.desk?.pins;
		const [settled, at, unsent] = [settledIn(stored), readAt(pulse), unsentIn(stored)];
		const next = unsent.find(({ id, tab }) => tab === TAB || left.includes(id));
		return [
			open &&
				pins &&
				Subscription.make('came', open.entry, () =>
					Stream.fromEffect(
						Effect.map(Clock.currentTimeMillis, (at) => LongMenuMessage.Came({ at }))
					)
				),
			next && Subscription.make('send', next.id, () => Stream.fromEffect(sending(person, next))),
			list !== undefined &&
				unsent.length === 0 &&
				at > settled &&
				Subscription.make('pins', [at, settled], () =>
					Stream.succeed(LongMenuMessage.ReadPins({ list }))
				)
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
				isNarrow ? tipped(ALL, (trigger) => trigger(opener)) : h.li.key(ALL).children(opener)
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
						refused && !isNarrow && h.p.class(text).attr('role', 'alert').children(refused),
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
											Unpinned: ({ entry }) => LongMenuMessage.Pinned({ entry, is: false })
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
			h.div.class('sr-only').attr('role', 'status').children(said),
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
