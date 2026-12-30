import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Component, Head, UiSchema, type Query, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Anchor,
	anchorLabel,
	ArchivedBadge,
	Avatar,
	Badge,
	Button,
	buttonClass,
	CircleAlertIcon,
	cn,
	DropdownMenu,
	Icon,
	Skeleton
} from '#repo/components/internal';
import {
	isInUse,
	ownerOf,
	WhoIsHere,
	type HistoryEntry,
	type StoredFile
} from '#repo/core/internal';
import { besideArchived, initialsOf, pastTime, type AnyBoundField } from '#repo/fields/internal';
import { changesAfter, readAt } from '../action/changes.ts';
import type { RecordFile } from '../files/record-file.ts';
import type { AsksSource } from '../files/uploads.ts';
import { ArriveAtPlace, FocusIfLost } from '../focus.ts';
import { formFallback } from './fallbacks.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { archivedNote } from './archive.ts';
import {
	AnyRow,
	capital,
	labelsOf,
	PageEvents,
	plainRow,
	valuesOf,
	type AnyFound,
	type Kit
} from './kit.ts';
import type { numbersOf } from './numbers.ts';
import { BLOCKED, HEADING, itemOf, linkItemOf, message, noticeOn, PAGE } from './parts.ts';
import { Place, PlaceLinks } from './places.ts';
import { whoEdits } from './who-edits.ts';
import { recordFieldsOf, shownIn, usedIn, valuesIn, type Group } from './record-fields.ts';
import { iconOf } from './action-icon.ts';
import { routeTo } from './routes.ts';
import { applySaved, SavedChange } from './saved.ts';

const RecordMessage = UiSchema.TaggedEnum({
	ClickedAction: { action: Schema.String, row: AnyRow },
	ToggledEntry: { entry: Schema.Int },
	ToggledHistory: {},
	ToggledGroup: { group: Schema.String },
	ClickedBack: { past: Schema.Int, at: Schema.Number },
	OpenedBack: {},
	SavedBack: { change: SavedChange },
	ClosedBack: {},
	Landed: {}
});
type RecordMessage = typeof RecordMessage.Type;
type H = Html.H<RecordMessage>;
type Contents = View.Children<RecordMessage, AsksSource>;

export const RecordProps = Schema.Struct({
	id: Schema.String,
	saved: Schema.Array(SavedChange),
	lists: Schema.Array(Place),
	covered: Schema.Boolean,
	who: Schema.NullOr(WhoIsHere),
	waiting: Schema.Array(Schema.String),
	landings: Schema.Int,
	person: Schema.String
});

const RecordModel = Schema.Struct({
	opened: Schema.Array(Schema.Int),
	whole: Schema.Boolean,
	unfolded: Schema.Array(Schema.String),
	back: Schema.Struct({
		turn: Schema.Int,
		to: Schema.NullOr(Schema.Struct({ past: Schema.Int, at: Schema.Number })),
		waits: Schema.Boolean
	})
});
type RecordModel = typeof RecordModel.Type;

const BOX = 'overflow-hidden rounded-md border';
const FIELDS = 'grid grid-cols-2 max-md:grid-cols-1';

const fieldRow = (
	h: H,
	{ title, size, texts }: AnyBoundField,
	wide: boolean,
	value: Contents[number]
) =>
	h.div
		.class(
			cn(
				'-mt-px grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 border-t px-2 pt-2 pb-2.25',
				wide && 'col-span-full',
				(size === 'wide' || texts.length > 0) && 'max-md:grid-cols-1 max-md:gap-y-1'
			)
		)
		.children(
			h.dt.class('text-muted-foreground').children(title),
			h.dd.class('min-w-0 text-pretty wrap-anywhere').children(value)
		);

const SHOWN = 60;
const NEWEST = 3;
const LINES = 10;

const shortened = (text: string) => {
	if (text.length <= SHOWN + 20) return text;
	const end = text.lastIndexOf(' ', SHOWN);
	return `${text.slice(0, end < SHOWN / 2 ? SHOWN : end)}...`;
};

const wideAmong = (fields: readonly AnyBoundField[]) => {
	const wide = new Set<string>();
	let open: string | undefined;
	for (const { id, wholeRow } of fields) {
		if (wholeRow) {
			if (open !== undefined) wide.add(open);
			wide.add(id);
			open = undefined;
		} else open = open === undefined ? id : undefined;
	}
	if (open !== undefined) wide.add(open);
	return wide;
};

const LINK =
	'block w-fit rounded-sm underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

const RAIL =
	'order-first -mb-2 flex flex-row-reverse flex-wrap justify-end gap-2 min-[1100px]:order-none min-[1100px]:mb-0 min-[1100px]:flex-nowrap min-[1100px]:justify-start min-[1100px]:flex-col min-[1100px]:rounded-md min-[1100px]:border min-[1100px]:p-3';

const SMALL = 'h-6 px-1.5 text-xs text-muted-foreground max-md:h-8';

const RAIL_ITEM =
	'w-full gap-2 min-[1100px]:h-8 min-[1100px]:justify-start min-[1100px]:border-transparent min-[1100px]:bg-transparent min-[1100px]:px-1.75 min-[1100px]:font-normal min-[1100px]:shadow-none min-[1100px]:dark:border-transparent min-[1100px]:dark:not-hover:bg-transparent';

const IN_ONE_ROW = 2;
const ONLY_IN_RAIL = 'max-[1099px]:hidden';

const REASON =
	'order-1 basis-full text-xs text-pretty text-muted-foreground min-[1100px]:order-none min-[1100px]:-mt-1 min-[1100px]:basis-auto';

const SPLIT =
	'flex flex-col gap-8 min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1fr)_18rem] min-[1100px]:items-start';

const STACK = 'contents min-[1100px]:flex min-[1100px]:flex-col min-[1100px]:gap-8';

const FLOATED = 'flex flex-col gap-8 min-[1100px]:-mb-8 min-[1100px]:flow-root';

const FLOATED_FIELDS =
	'min-[1100px]:float-left min-[1100px]:mb-8 min-[1100px]:w-[calc(100%-20rem)]';

export const recordPageOf = (
	kit: Kit,
	File?: RecordFile,
	buildNumbers?: () => ReturnType<typeof numbersOf>
) => {
	const { resource, queries, noun } = kit;
	const { resourceName } = resource;
	const hasLists = resource.lists.length > 0;
	const Heading = Html.ref(`${resourceName}RecordHeading`, 'h1');

	const groupsOf = recordFieldsOf(kit);
	const GoBack = Component.lazy(`${resourceName}GoBack`, () =>
		import('./go-back.ts').then(({ goBackOf }) => goBackOf(kit))
	);
	const asksForMore =
		kit.update !== undefined &&
		Object.entries(kit.inputs(kit.update)).some(
			([id, { optional }]) =>
				!optional && !(ownerOf(resource.schema.fields, id) in resource.schema.fields)
		);

	const placesRow = (h: H, groups: readonly Group[], lists: readonly Place[]) => {
		const places = [
			...(groups.length > 1 ? groups.map(({ id, title }) => ({ id, title })) : []),
			...lists
		];
		return (
			places.length > 2 &&
			PlaceLinks(h, {
				key: 'places',
				props: { label: groups.length > 1 ? 'On this page' : 'Lists', marks: false, places }
			})
		);
	};

	const groupOf = (h: H, { id, title, section }: Group, ...box: Contents) =>
		h.section
			.key(id)
			.class('flex min-w-0 flex-col gap-3')
			.attrs(section ? { 'aria-labelledby': h.id(`group-${id}`) } : { 'aria-label': title })
			.children(
				section &&
					h.h2
						.id(h.id(`group-${id}`))
						.class('flex min-h-8 scroll-mt-4 items-center text-lg font-semibold outline-hidden')
						.attrs({ 'data-place': id, tabindex: '-1' })
						.children(title),
				h.div.class(BOX).children(...box)
			);

	const fieldGroup = (
		h: H,
		found: AnyFound,
		{
			group,
			person,
			now,
			unfolded
		}: {
			readonly group: Group;
			readonly person: string;
			readonly now: number;
			readonly unfolded: readonly string[];
		}
	) => {
		const { record, labels, deleted } = found;
		const values = valuesIn(found);
		const { id: name, title, items, section } = group;
		const isFolding = section !== undefined && !isInUse(section, values);
		const isFolded = isFolding && !unfolded.includes(name);
		const used = usedIn(group, values);
		const visible = isFolded ? used : items;
		const others = items.length - used.length;
		const wide = wideAmong(visible);
		return groupOf(
			h,
			group,
			visible.length > 0 &&
				h.dl
					.id(h.id(`fields-${name}`))
					.class(FIELDS)
					.children(
						visible.map((field) => {
							const { id, relation } = field;
							const [value, label] = [values[id], labelsOf({ labels })[id]];
							const own = kit.cells[id];
							const hrefOf = (held: unknown, of: unknown = relation, at = id) =>
								deleted?.[at]?.includes(String(held)) ? undefined : kit.hrefOf(of, held, person);
							const isArchived = (held: string, at = id) =>
								found.archivedReferences?.[at]?.includes(held) === true;
							const drawn = own
								? own(h, { value, label, record: valuesOf(record), now })
								: field.display(h, {
										value: value as never,
										label,
										now,
										hrefOf,
										isArchived,
										fileOf:
											File &&
											((file: StoredFile, part = '', as?: string) =>
												File(h, {
													key: `${id} ${part} ${file.key}`,
													props: {
														record: record.id,
														file,
														small: part !== '',
														picture: as === 'picture'
													}
												}))
									});
							const href = relation && hrefOf(value);
							const named = href ? h.a.class(LINK).attr('href', href).children(drawn) : drawn;
							const isMarked = relation && typeof value === 'string' && isArchived(value);
							return fieldRow(
								h,
								field,
								wide.has(id),
								isMarked ? besideArchived(h, named) : named
							).key(id);
						})
					),
			isFolding &&
				h.div
					.class('flex items-center justify-between gap-3 border-t py-1 pr-1 pl-2 first:border-t-0')
					.children(
						h.p
							.class('py-1 text-pretty text-muted-foreground')
							.children(
								`${others} other ${others === 1 ? 'value' : 'values'}. ${section.otherwise}`
							),
						Button(h, {
							variant: 'ghost',
							size: 'sm',
							onPress: RecordMessage.ToggledGroup({ group: name })
						})
							.attrs({
								'aria-expanded': isFolded ? 'false' : 'true',
								'aria-controls': h.id(`fields-${name}`)
							})
							.children(
								isFolded ? 'Show' : 'Hide',
								h.span.class('sr-only').children(` the values of ${title}`)
							)
					)
		);
	};

	const changeIn = ({ field, part, before, after }: HistoryEntry['changes'][number]) => {
		const { title, language, within, changeOf, tells, langOf } = kit.field(field);
		const [from, to] = changeOf(before, after);
		const line = within ? `${within.title}, ${title}` : title;
		const named = language ? `${title} (${language.name})` : line;
		const change = { field, title: named, from, to, told: tells(before, after), langOf };
		const { parts, columns } = kit.field(ownerOf(resource.schema.fields, field));
		if (!parts) return change;
		if (part === undefined) return { ...change, told: 'Order changed' };
		const naming = columns.find(({ id }) => id === parts.title);
		const isText = !naming || naming.relation || naming.texts.length > 0;
		const text = isText ? String(part ?? '') : naming.text({ value: part });
		const name = `${capital(parts.noun.one)} ${text}`.trim();
		const isWhole = field.split('.').length === 2;
		return isWhole
			? { ...change, title: '', told: `${name} ${after === null ? 'removed' : 'added'}` }
			: { ...change, title: `${name}, ${named}` };
	};

	const entryOf = (
		h: H,
		{ title, person, message, changes, at, revision, opens }: HistoryEntry,
		{
			entry,
			opened,
			now,
			back
		}: {
			readonly entry: number;
			readonly opened: boolean;
			readonly now: number;
			readonly back: RecordModel['back'];
		}
	) => {
		const made = changes.map(changeIn);
		const past = opens === true && !asksForMore ? revision : undefined;
		const hasMany = made.length > LINES + 1;
		const isLong =
			hasMany ||
			[message ?? '', ...made.flatMap(({ from, to, told }) => told ?? [from, to])].some(
				(text) => shortened(text) !== text
			);
		const shown = opened ? (text: string) => text : shortened;
		const text = cn('text-pretty wrap-anywhere', opened && 'whitespace-pre-line');
		const time = (space = '') =>
			h.p.class(cn('text-xs text-muted-foreground', space)).children(pastTime(at, now));
		return h.div.class('min-w-0 flex-1 pt-0.5').children(
			h.p.class('truncate font-medium').attr('title', person).children(person),
			(title !== null || made.length === 0) && h.p.children(title ?? 'Changed'),
			made.slice(0, hasMany && !opened ? LINES : undefined).map((change) => {
				const { field, title, from, to, told, langOf } = change;
				const line = h.p.key(field).class(text);
				if (told !== undefined)
					return line.children(
						title !== '' && [h.span.class('text-muted-foreground').children(`${title}:`), ' '],
						shown(told)
					);
				return line.children(
					h.span.class('text-muted-foreground').children(title),
					' ',
					h.span.attr('lang', langOf(from)).children(shown(from)),
					' ',
					h.span.attr('aria-hidden', 'true').children('→'),
					h.span.class('sr-only').children('changed to'),
					' ',
					h.span.attr('lang', langOf(to)).children(shown(to))
				);
			}),
			message !== null && h.p.class(cn(text, 'text-muted-foreground')).children(shown(message)),
			isLong || past !== undefined
				? h.div.class('mt-0.5 flex flex-wrap items-center gap-x-1').children(
						time(),
						isLong &&
							Button(h, {
								variant: 'ghost',
								size: 'sm',
								class: SMALL,
								onPress: RecordMessage.ToggledEntry({ entry })
							})
								.attr('aria-expanded', opened ? 'true' : 'false')
								.children(
									opened ? 'Show less' : 'Show all',
									h.span.class('sr-only').children(` of the change by ${person}`)
								),
						past !== undefined &&
							Button(h, {
								variant: 'ghost',
								size: 'sm',
								class: SMALL,
								onPress: RecordMessage.ClickedBack({ past, at })
							})
								.key('back')
								.attr('aria-busy', back.waits && back.to?.past === past ? 'true' : undefined)
								.children(
									'Go back to this',
									h.span.class('sr-only').children(`, the state of ${pastTime(at, now)}`)
								)
					)
				: time('mt-0.5')
		);
	};

	const historyOf = (
		h: H,
		{ history }: AnyFound,
		viewer: string,
		now: number,
		{ opened, whole, back }: RecordModel
	) => {
		const mayHide = kit.mayHide(viewer);
		const isLong = hasLists && history.length > NEWEST + 1;
		const entries = isLong && !whole ? history.slice(0, NEWEST) : history;
		return h.section
			.class(cn('flex min-w-0 flex-col gap-3', hasLists && 'max-[1099px]:order-last'))
			.attr('aria-labelledby', h.id('history'))
			.children(
				h.h2
					.class('flex min-h-8 items-center gap-2 text-lg font-semibold')
					.id(h.id('history'))
					.children(
						'History',
						h.span
							.class('text-sm font-normal text-muted-foreground tabular-nums')
							.children(String(history.length))
					),
				h.ol.class('flex flex-col').children(
					entries.map((each, index) => {
						const entry = history.length - index;
						const changes = each.changes.filter(
							({ field }) => !mayHide(ownerOf(resource.schema.fields, field))
						);
						return h.li
							.key(String(entry))
							.class(
								'relative flex gap-3 pb-5 not-last:before:absolute not-last:before:top-7 not-last:before:bottom-1 not-last:before:left-[11.5px] not-last:before:w-px not-last:before:bg-border last:pb-0'
							)
							.children(
								Avatar(h, { fallback: initialsOf(each.person), class: 'size-6' }),
								entryOf(
									h,
									{ ...each, changes },
									{
										entry,
										opened: opened.includes(entry),
										now,
										back
									}
								)
							);
					})
				),
				isLong &&
					Button(h, {
						variant: 'outline',
						size: 'sm',
						class: 'self-start',
						onPress: RecordMessage.ToggledHistory()
					})
						.attr('aria-expanded', whole ? 'true' : 'false')
						.children(whole ? 'Show fewer entries' : `Show all ${history.length} entries`)
			);
	};

	const actionsOf = (
		h: H,
		row: AnyRow,
		person: string,
		waiting: readonly string[]
	): Contents[number] => {
		const { available } = row;
		const busy = (action: string) => (waiting.includes(action) ? 'true' : undefined);
		const stateOf = (action: string, reason: string | undefined) =>
			reason !== undefined || waiting.includes(action) ? { props: BLOCKED } : {};
		const click = (action: string) => RecordMessage.ClickedAction({ action, row: plainRow(row) });
		const [main, others] = [kit.mainOffers(available), kit.otherOffers(available)];
		const links = kit.linksOn(row, person);
		const hasOthers = links.length + others.length > 0;
		if (main.length === 0 && !hasOthers) return null;
		const variant = main.length > 0 ? 'ghost' : 'outline';
		const inMenu = main.slice(IN_ONE_ROW);
		const reasonOf = (action: string, reason: string | undefined, rail?: string | false) =>
			reason !== undefined &&
			h.p
				.key(`why ${action}`)
				.id(h.id(`why ${action}`))
				.class(cn(REASON, rail))
				.children(reason);
		const describe = (action: string, reason: string | undefined) =>
			reason === undefined ? undefined : h.id(`why ${action}`);
		return h.div
			.class(RAIL)
			.attrs({ role: 'group', 'aria-label': 'Actions' })
			.children(
				main.flatMap(({ action: { actionName, title, danger }, reason }, index) => {
					const rail = index >= IN_ONE_ROW && ONLY_IN_RAIL;
					return [
						Button(h, {
							variant: index === 0 && !danger && reason === undefined ? 'default' : 'outline',
							size: 'default',
							class: cn('max-md:flex-1', rail),
							...stateOf(actionName, reason),
							onPress: click(actionName)
						})
							.key(actionName)
							.attr('aria-busy', busy(actionName))
							.attr('aria-describedby', describe(actionName, reason))
							.children(title),
						reasonOf(actionName, reason, rail)
					];
				}),
				hasOthers &&
					h.div
						.class(
							main.length > 0
								? 'hidden min-[1100px]:-mx-3 min-[1100px]:mt-1 min-[1100px]:-mb-1 min-[1100px]:block min-[1100px]:border-t min-[1100px]:px-2 min-[1100px]:pt-2'
								: 'flex gap-2 max-md:flex-1 max-md:*:flex-1 min-[1100px]:-m-1 min-[1100px]:flex-col min-[1100px]:gap-0'
						)
						.children(
							others.flatMap(({ action, reason }) => [
								Button(h, {
									variant,
									size: 'default',
									class: RAIL_ITEM,
									...stateOf(action.actionName, reason),
									onPress: click(action.actionName)
								})
									.key(action.actionName)
									.attr('aria-busy', busy(action.actionName))
									.attr('aria-describedby', describe(action.actionName, reason))
									.children(Icon(h, iconOf(action)), action.title),
								reasonOf(action.actionName, reason)
							]),
							links.map((link) =>
								Anchor(h, link)
									.key(`link ${link.title}`)
									.class(buttonClass({ variant, size: 'default', class: RAIL_ITEM }))
									.children(anchorLabel(h, link.title, link, 'before'))
							)
						),
				main.length > 0 &&
					(hasOthers || inMenu.length > 0) &&
					h.div.class('min-[1100px]:hidden').children(
						DropdownMenu(h, {
							key: 'more',
							props: {
								label: 'More actions',
								variant: 'outline',
								size: 'icon',
								items: [...[...inMenu, ...others].map(itemOf), ...links.map(linkItemOf)]
							},
							onEmit: { Opened: () => undefined, Picked: ({ value }) => click(value) }
						})
					)
			);
	};

	let Numbers: ReturnType<typeof numbersOf> | undefined;
	const numbersOn = (h: H, { id, person }: typeof RecordProps.Type, asks: boolean) => {
		if (!buildNumbers || kit.numbersFor(person, 'record').length === 0) return null;
		Numbers ??= buildNumbers();
		return h.div
			.key('numbers')
			.class(cn('order-first', asks ? 'min-[1100px]:order-none' : 'min-[1100px]:hidden'))
			.attr('inert', asks ? undefined : '')
			.children(
				Numbers(h, {
					key: 'numbers',
					props: { person, route: routeTo(resourceName, 'record', { id }), drawer: null, asks },
					onEmit: { Closed: () => undefined, Left: () => undefined }
				})
			);
	};

	const loading = (h: H, props: typeof RecordProps.Type) => {
		const { person, lists, who } = props;
		const bar = Skeleton(h, { class: 'my-0.5 h-4 w-3/5' });
		const groups = groupsOf(person, {});
		return h.div.class(PAGE).children(
			h.div.class('sr-only').attr('role', 'status').children(`Loading ${noun.one}...`),
			h.div
				.class(cn('flex h-8 items-center', who !== null && 'mb-3.5'))
				.children(Skeleton(h, { class: 'h-6 w-28' })),
			placesRow(h, groups, lists),
			h.div.class(SPLIT).children(
				kit.mayAct(person) &&
					Skeleton(h, {
						class: 'order-first -mb-2 h-9 md:w-52 min-[1100px]:hidden'
					}).attr('aria-hidden', 'true'),
				numbersOn(h, props, false),
				h.div
					.class(STACK)
					.attr('aria-hidden', 'true')
					.children(
						groups.map((group) => {
							const wide = wideAmong(group.items);
							const rows = group.items.map((field) =>
								fieldRow(h, field, wide.has(field.id), bar).key(field.id)
							);
							return groupOf(h, group, h.dl.class(FIELDS).children(rows));
						})
					),
				h.div
					.class('flex flex-col gap-3 max-[1099px]:hidden')
					.attr('aria-hidden', 'true')
					.children([1, 2, 3].map((row) => Skeleton(h, { class: 'h-9' }).key(String(row))))
			)
		);
	};

	const nameIn = (result: Query.Result<typeof queries.ReadRecord>, person: string) => {
		const found = refusalIn(result) ? null : Option.getOrNull(AsyncResult.value(result));
		return found && kit.titleOf(found, person);
	};

	return Html.component({
		name: `${resourceName}Record`,
		props: RecordProps,
		model: RecordModel,
		message: RecordMessage,
		events: PageEvents,
		slots: ['lists'],
		queries: {
			found: {
				query: queries.ReadRecord,
				args: ({ props: { id, person } }) => (kit.mayOpen(person, 'record') ? { id } : undefined)
			}
		}
	}).make({
		init: () => ({
			opened: [],
			whole: false,
			unfolded: [],
			back: { turn: 0, to: null, waits: false }
		}),
		onPropsChange: ({ landings }, previous) =>
			landings === previous.landings ? undefined : RecordMessage.Landed(),
		update: {
			ClickedAction: ($, { action, row }) =>
				$.emit(
					action === kit.update?.actionName
						? PageEvents.OpenedForm({ id: row.record.id })
						: PageEvents.Asked({ action, row })
				),
			ToggledEntry: ($, { entry }) =>
				$.evolve({
					opened: (opened) =>
						opened.includes(entry) ? opened.filter((each) => each !== entry) : [...opened, entry]
				}),
			ToggledHistory: ($) => $.evolve({ whole: (whole) => !whole }),
			ToggledGroup: ($, { group }) =>
				$.evolve({
					unfolded: (unfolded) =>
						unfolded.includes(group)
							? unfolded.filter((each) => each !== group)
							: [...unfolded, group]
				}),
			ClickedBack: ($, { past, at }) =>
				$.evolve({
					back: (back) => (back.to ? back : { turn: back.turn + 1, to: { past, at }, waits: true })
				}),
			OpenedBack: ($) => $.evolve({ back: (back) => ({ ...back, waits: false }) }),
			SavedBack: ($, { change }) => $.emit(PageEvents.Saved({ change })),
			ClosedBack: ($) =>
				$.evolve({ back: ({ turn }) => ({ turn, to: null, waits: false }) }).run(
					FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop)
				),
			Landed: ($) => $.run(FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop))
		},
		head: ({ props: { person }, queries: { found } }) => [
			Head.title(
				nameIn(found, person) ??
					(AsyncResult.isInitial(found) && kit.mayOpen(person, 'record')
						? `Loading ${noun.one}`
						: kit.one)
			)
		],
		view: (h, model) => {
			const { id, lists, covered, waiting, person, who } = h.props;
			const result = h.queries.found;
			const refusal = refusalIn(result);
			if (refusal === 'Denied' || !kit.mayOpen(person, 'record'))
				return message(h, Heading, kit.one, `You do not have the right to see this ${noun.one}.`);
			if (refusal)
				return message(h, Heading, kit.one, `The server refuses to show this ${noun.one}.`);
			if (AsyncResult.isInitial(result)) return loading(h, h.props);
			const answer = AsyncResult.value(result);
			if (Option.isNone(answer))
				return message(h, Heading, kit.one, `Failed to load this ${noun.one}. Trying again.`);
			const found = answer.value;
			if (found === null)
				return message(
					h,
					Heading,
					`${kit.one} not found`,
					`There is no ${noun.one} at this address.`
				);

			const saved = h.props.saved.filter((change) => change.id === id);
			const changed = applySaved(resource, found, changesAfter(saved, result));
			const now = readAt(result);
			const notice = noticeOn('This page', result, saved);
			const current = changed ?? found;
			const removed = found.removed || changed === null;
			const title = kit.titleOf(current, person);
			const groups = groupsOf(person, current.record, current.withheld);
			const beside = shownIn(groups, valuesIn(current)).map(({ id }) => id);
			const second = kit.subtitleOf(current, person, beside);
			const isArchived = !removed && kit.isArchived(valuesOf(current.record));
			return h.div
				.class(PAGE)
				.onMount(ArriveAtPlace())
				.children(
					h.div.children(
						h.div.class('flex flex-wrap items-center gap-x-3 gap-y-2').children(
							h.h1
								.ref(Heading)
								.class(cn(HEADING, 'scroll-mt-6'))
								.attrs({
									'data-place': groups[0]?.section ? undefined : groups[0]?.id,
									tabindex: '-1',
									lang: kit.langOf(title)
								})
								.children(title),
							removed
								? Badge(h, { variant: 'secondary' }).children('Removed')
								: kit.badgeOf(h, current, person),
							isArchived && ArchivedBadge(h),
							notice !== '' &&
								h.p
									.class('flex items-center gap-2 md:ml-auto')
									.attr('role', 'status')
									.children(Icon(h, CircleAlertIcon, 'size-4 shrink-0'), notice)
						),
						second !== '' && h.p.class('mt-1 text-muted-foreground wrap-anywhere').children(second),
						who && whoEdits(h, who, 'page')
					),
					isArchived && archivedNote(h, kit, current, person),
					placesRow(h, groups, lists),
					h.div.class(hasLists ? FLOATED : SPLIT).children(
						h.div
							.class(cn(STACK, hasLists && FLOATED_FIELDS))
							.children(
								groups.map((group) =>
									fieldGroup(h, current, { group, person, now, unfolded: model.unfolded })
								)
							),
						h.aside
							.class(
								cn(
									'contents min-[1100px]:flex min-[1100px]:min-w-0 min-[1100px]:flex-col min-[1100px]:gap-8',
									hasLists
										? 'min-[1100px]:float-right min-[1100px]:mb-8 min-[1100px]:w-72'
										: 'min-[1100px]:sticky min-[1100px]:top-6'
								)
							)
							.attr('inert', covered ? '' : undefined)
							.children(
								!removed && actionsOf(h, current, person, waiting),
								!removed && numbersOn(h, h.props, true),
								historyOf(h, current, person, now, model)
							),
						hasLists &&
							h.div
								.class('contents min-[1100px]:*:mb-8')
								.attr('inert', covered ? '' : undefined)
								.children(h.slots.lists)
					),
					model.back.to &&
						GoBack(h, {
							key: `back ${model.back.turn}`,
							props: {
								...model.back.to,
								id,
								turn: model.back.turn,
								row: plainRow(current),
								person
							},
							onEmit: {
								Arrived: () => RecordMessage.OpenedBack(),
								Saved: ({ change }) => RecordMessage.SavedBack({ change }),
								Closed: () => RecordMessage.ClosedBack()
							},
							fallback: ({ _tag }) => formFallback(h, _tag === 'Failure')
						})
				);
		}
	});
};
