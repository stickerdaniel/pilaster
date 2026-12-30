import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Skeleton } from '#repo/components/internal';
import { HistoryEntry, otherEndOf, withArticle, type LinkEntry } from '#repo/core/internal';
import { isLost, moveFocus } from '../focus.ts';
import { ReadLinkPast } from '../resource/link-past.ts';
import type { LateCalls } from '../resource/panel-queries.ts';
import { rereadWith } from '../resource/resource-queries.ts';
import {
	entriesDrawn,
	historyFrame,
	lineIn,
	moreButton,
	newestOf,
	ownEntriesOf,
	type ToldEntry
} from './history.ts';
import type { Kit } from './kit.ts';
import { linkKindsAt } from './link-kinds.ts';

const Props = Schema.Struct({
	id: Schema.String,
	person: Schema.String,
	own: Schema.Array(HistoryEntry),
	now: Schema.Number,
	waitsFor: Schema.NullOr(Schema.Int),
	after: Schema.optionalKey(Schema.String)
});
type Props = typeof Props.Type;

const Asked = UiSchema.TaggedEnum({ AskedBack: { past: Schema.Int, at: Schema.Number } });

const Message = UiSchema.TaggedEnum({
	ToggledEntry: { entry: Schema.String },
	ToggledWhole: {},
	ClickedEarlier: {},
	ClickedBack: { past: Schema.Int, at: Schema.Number }
});
type Message = typeof Message.Type;

export type LinkedHistory = Component.Mountable<Props, typeof Asked.Type, LateCalls>;

const TakeFocusIfLost = Mount.make('TakeFocusIfLost', {}, (element: HTMLElement) =>
	Effect.sync(() => {
		if (isLost()) moveFocus(element, { preventScroll: true });
		return Component.noop;
	})
);

const DONE = { added: 'Linked', updated: 'Changed the link to', removed: 'Removed' };

const NAME =
	'rounded-sm underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

export const linkedHistoryOf = (kit: Kit): LinkedHistory => {
	const { resource, noun, setup } = kit;
	const { resourceName } = resource;
	const among = setup.panel.resources;
	const hasLists = resource.lists.length > 0;
	const ownEntries = ownEntriesOf(kit);
	for (const link of linkKindsAt(kit)) rereadWith(link, ReadLinkPast);

	const titleOf = (h: Html.H<Message>, entry: LinkEntry, person: string) => {
		const { what, link, other } = entry;
		const held = among.find((each) => each.resourceName === entry.resource);
		const end = held && otherEndOf(held, entry.through, among);
		const kind = end?.isShared ? ` (${held?.noun.one})` : '';
		const one = end?.noun.one ?? 'record';
		if (what === 'ended') return h.p.children(`A link to a deleted ${one} ended${kind}`);
		const name = other || withArticle(one);
		const href = kit.hrefOf(held?.schema, link, person);
		const named = href ? h.a.class(NAME).attr('href', href).children(name) : name;
		return h.p.class('text-pretty wrap-anywhere').children(DONE[what], ' ', named, kind);
	};

	const linkEntry = (
		h: Html.H<Message>,
		entry: LinkEntry,
		key: string,
		{ person, opened }: { readonly person: string; readonly opened: readonly string[] }
	): ToldEntry<Message> => {
		const held = setup.pagesOf(entry.resource)?.kit;
		const mayHide = held?.mayHide(person);
		const seen = <Each extends { readonly field: string }>(all: readonly Each[]) =>
			all.filter(({ field }) => mayHide && !mayHide(field.split('.')[0] ?? field));
		return {
			key,
			person: entry.person,
			title: titleOf(h, entry, person),
			lines: held
				? [
						...seen(entry.values).map(({ field, part, value }) => {
							const line = lineIn(held, {
								field,
								before: null,
								after: value,
								...(part !== undefined && { part })
							});
							return { ...line, told: line.told ?? line.to };
						}),
						...seen(entry.changes).map((change) => lineIn(held, change))
					]
				: [],
			message: null,
			at: entry.at,
			opened: opened.includes(key),
			onToggle: Message.ToggledEntry({ entry: key })
		};
	};

	const History: LinkedHistory = Html.component({
		name: `${resourceName}LinkedHistory`,
		props: Props,
		model: Schema.Struct({
			opened: Schema.Array(Schema.String),
			whole: Schema.Boolean,
			goesOn: Schema.Boolean
		}),
		message: Message,
		events: Asked,
		queries: {
			page: {
				query: ReadLinkPast,
				args: ({ props: { id, after = null } }) => ({ resource: resourceName, id, after })
			}
		}
	})
		.make({
			init: () => ({ opened: [], whole: !hasLists, goesOn: false }),
			update: {
				ToggledEntry: ($, { entry }) =>
					$.evolve({
						opened: (opened) =>
							opened.includes(entry) ? opened.filter((each) => each !== entry) : [...opened, entry]
					}),
				ToggledWhole: ($) => $.evolve({ whole: (whole) => !whole, goesOn: () => false }),
				ClickedEarlier: ($) => $.evolve({ goesOn: () => true }),
				ClickedBack: ($, { past, at }) => $.emit(Asked.AskedBack({ past, at }))
			},
			view: (h, { opened, whole, goesOn }) => {
				const { id, person, own, now, waitsFor, after } = h.props;
				const result = h.queries.page;
				const isFirst = after === undefined;
				const answer = Option.getOrNull(AsyncResult.value(result));
				if (AsyncResult.isInitial(result) && !answer) {
					const rows = h.div
						.class('flex flex-col gap-3')
						.children(
							h.div.class('sr-only').attr('role', 'status').children('Loading the history...'),
							...[1, 2, 3].map((row) => Skeleton(h, { class: 'h-9' }).key(String(row)))
						);
					return isFirst
						? historyFrame(h, { hasLists, count: undefined }, rows)
						: h.div.key('stretch').attr('tabindex', '-1').onMount(TakeFocusIfLost()).children(rows);
				}
				const next = answer?.next ?? null;
				const links = answer?.entries ?? [];
				const until = next === null ? -Infinity : (links.at(-1)?.at ?? -Infinity);
				const here = own.filter(({ at }) => at >= until).length;
				const entries = [
					...ownEntries(h, own, {
						viewer: person,
						opened,
						onToggle: (entry) => Message.ToggledEntry({ entry }),
						onBack: (past, at) => Message.ClickedBack({ past, at }),
						waitsFor
					}).slice(0, here),
					...links.map((entry, index) =>
						linkEntry(h, entry, `link ${index} ${entry.at} ${entry.link ?? ''}`, { person, opened })
					)
				].sort((a, b) => b.at - a.at);
				const isWhole = whole || !isFirst;
				const newest = newestOf(entries);
				const shown = isWhole ? entries : newest;
				const isFolding = isFirst && hasLists && (newest.length < entries.length || next !== null);
				const earlier =
					next !== null &&
					isWhole &&
					(goesOn
						? History(h, {
								key: 'earlier',
								props: { id, person, own: own.slice(here), now, waitsFor, after: next },
								onEmit: { AskedBack: (asked) => Message.ClickedBack(asked) }
							})
						: h.div
								.key('more')
								.class('pt-1')
								.children(
									moreButton(h, {
										text: 'Show earlier entries',
										onPress: Message.ClickedEarlier()
									})
								));
				const lost =
					!answer &&
					h.p
						.class('pb-3 text-pretty text-muted-foreground')
						.attr('role', 'status')
						.children(
							`Failed to load what happened to the links of this ${noun.one}. Trying again.`
						);
				const stretch = h.div
					.key('stretch')
					.attr('tabindex', isFirst ? undefined : '-1')
					.class('flex flex-col outline-hidden')
					.children(
						lost,
						entries.length > 0 && entriesDrawn(h, shown, now, next !== null && goesOn && isWhole),
						earlier
					);
				if (!isFirst) return stretch.onMount(TakeFocusIfLost());
				return historyFrame(
					h,
					{ hasLists, count: answer && next === null ? entries.length : undefined },
					stretch,
					isFolding &&
						moreButton(h, {
							text: whole
								? 'Show fewer entries'
								: next === null
									? `Show all ${entries.length} entries`
									: 'Show more entries',
							open: whole,
							onPress: Message.ToggledWhole()
						})
				);
			}
		})
		.pipe(Component.provide(ReadLinkPast.layer)) as LinkedHistory;
	return History;
};
