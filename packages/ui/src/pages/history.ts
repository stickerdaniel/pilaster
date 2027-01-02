import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Avatar, Button, cn, UNFOLDED } from '#repo/components/internal';
import { ownerOf, type HistoryEntry } from '#repo/core/internal';
import { initialsOf, pastTime } from '#repo/fields/internal';
import { capital, type Kit } from './kit.ts';

type Change = HistoryEntry['changes'][number];
type Drawn<Msg> = View.Children<Msg, never>[number];

const SHOWN = 60;
const NEWEST = 3;
const LINES = 10;
const OPENED_UNSEEN = 'Opened a field that you cannot see';
const SMALL = 'h-6 px-1.5 text-xs text-muted-foreground max-md:h-8';

const shortened = (text: string) => {
	if (text.length <= SHOWN + 20) return text;
	const end = text.lastIndexOf(' ', SHOWN);
	return `${text.slice(0, end < SHOWN / 2 ? SHOWN : end)}...`;
};

export const newestOf = <Entry>(entries: readonly Entry[]) =>
	entries.length > NEWEST + 1 ? entries.slice(0, NEWEST) : entries;

export interface HistoryLine {
	readonly field: string;
	readonly title: string;
	readonly from: string;
	readonly to: string;
	readonly told: string | undefined;
	readonly langOf: (text: string) => string | undefined;
}

export const lineIn = (kit: Kit, { field, part, before, after }: Change): HistoryLine => {
	const { title, language, within, changeOf, tells, langOf } = kit.field(field);
	const [from, to] = changeOf(before, after);
	const line = within ? `${within.title}, ${title}` : title;
	const named = language ? `${title} (${language.name})` : line;
	const change = { field, title: named, from, to, told: tells(before, after), langOf };
	const { parts, columns } = kit.field(ownerOf(kit.resource.schema.fields, field));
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

const openingOf = (kit: Kit, id: string): HistoryLine => {
	const { title, langOf } = kit.field(id);
	return { field: id, title, from: '', to: '', told: 'Opened', langOf };
};

export interface ToldEntry<Msg> {
	readonly key: string;
	readonly person: string;
	readonly title: Drawn<Msg>;
	readonly lines: readonly HistoryLine[];
	readonly message: string | null;
	readonly at: number;
	readonly opened: boolean;
	readonly onToggle: Msg;
	readonly back?: { readonly onPress: Msg; readonly waits: boolean } | undefined;
}

const told = <Msg>(
	h: Html.H<Msg>,
	{ person, title, lines, message, at, opened, onToggle, back }: ToldEntry<Msg>,
	now: number
) => {
	const hasMany = lines.length > LINES + 1;
	const isLong =
		hasMany ||
		[message ?? '', ...lines.flatMap(({ from, to, told }) => told ?? [from, to])].some(
			(text) => shortened(text) !== text
		);
	const shown = opened ? (text: string) => text : shortened;
	const text = cn('text-pretty wrap-anywhere', opened && 'whitespace-pre-line');
	const time = (space = '') =>
		h.p.class(cn('text-xs text-muted-foreground', space)).children(pastTime(at, now));
	return h.div.class('min-w-0 flex-1 pt-0.5').children(
		h.p.class('truncate font-medium').attr('title', person).children(person),
		title,
		lines.slice(0, hasMany && !opened ? LINES : undefined).map((change) => {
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
		isLong || back
			? h.div.class('mt-0.5 flex flex-wrap items-center gap-x-1').children(
					time(),
					isLong &&
						Button(h, {
							variant: 'ghost',
							size: 'sm',
							class: cn(SMALL, UNFOLDED.ghost),
							onPress: onToggle
						})
							.attr('aria-expanded', opened ? 'true' : 'false')
							.children(
								opened ? 'Show less' : 'Show all',
								h.span.class('sr-only').children(` of the change by ${person}`)
							),
					back &&
						Button(h, { variant: 'ghost', size: 'sm', class: SMALL, onPress: back.onPress })
							.key('back')
							.attr('aria-busy', back.waits ? 'true' : undefined)
							.children(
								'Go back to this',
								h.span.class('sr-only').children(`, the state of ${pastTime(at, now)}`)
							)
				)
			: time('mt-0.5')
	);
};

export const entriesDrawn = <Msg>(
	h: Html.H<Msg>,
	entries: ReadonlyArray<ToldEntry<Msg>>,
	now: number,
	goesOn = false
) =>
	h.ol.class('flex flex-col').children(
		entries.map((entry) =>
			h.li
				.key(entry.key)
				.class(
					cn(
						'relative flex gap-3 pb-5 before:absolute before:top-7 before:bottom-1 before:left-[11.5px] before:w-px before:bg-border',
						!goesOn && 'last:pb-0 last:before:hidden'
					)
				)
				.children(
					Avatar(h, { fallback: initialsOf(entry.person), class: 'size-6' }),
					told(h, entry, now)
				)
		)
	);

export const historyFrame = <Msg, R>(
	h: Html.H<Msg>,
	{ hasLists, count }: { readonly hasLists: boolean; readonly count: number | undefined },
	...children: View.Children<Msg, R>
) =>
	h.section
		.class(cn('flex min-w-0 flex-col gap-3', hasLists && 'max-[1099px]:order-last'))
		.attr('aria-labelledby', h.id('history'))
		.children(
			h.h2
				.class('flex min-h-8 items-center gap-2 text-lg font-semibold')
				.id(h.id('history'))
				.children(
					'History',
					count !== undefined &&
						h.span
							.class('text-sm font-normal text-muted-foreground tabular-nums')
							.children(String(count))
				),
			...children
		);

export const moreButton = <Msg>(
	h: Html.H<Msg>,
	{ text, open, onPress }: { readonly text: string; readonly open?: boolean; readonly onPress: Msg }
) =>
	Button(h, { variant: 'outline', size: 'sm', class: cn('self-start', UNFOLDED.outline), onPress })
		.attr('aria-expanded', open === undefined ? undefined : open ? 'true' : 'false')
		.children(text);

export interface OwnPast<Msg> {
	readonly viewer: string;
	readonly opened: readonly string[];
	readonly onToggle: (entry: string) => Msg;
	readonly onBack: (past: number, at: number) => Msg;
	readonly waitsFor: number | null;
}

export const ownEntriesOf = (kit: Kit) => {
	const { fields } = kit.resource.schema;
	const asksForMore =
		kit.update !== undefined &&
		Object.entries(kit.inputs(kit.update)).some(
			([id, { optional }]) => !optional && !(ownerOf(fields, id) in fields)
		);
	return <Msg>(
		h: Html.H<Msg>,
		history: readonly HistoryEntry[],
		{ viewer, opened, onToggle, onBack, waitsFor }: OwnPast<Msg>
	): ReadonlyArray<ToldEntry<Msg>> => {
		const mayHide = kit.mayHide(viewer);
		return history.map((each, index) => {
			const { revision, person, message, at, shown } = each;
			const isUnseen = shown === null || (shown !== undefined && mayHide(shown));
			const title = isUnseen ? OPENED_UNSEEN : shown === undefined ? each.title : null;
			const key = String(history.length - index);
			const changes = each.changes
				.filter(({ field }) => !mayHide(ownerOf(fields, field)))
				.map((change) => lineIn(kit, change));
			const lines = shown == null || isUnseen ? changes : [openingOf(kit, shown)];
			const past = each.opens === true && !asksForMore ? revision : undefined;
			return {
				key,
				person,
				message,
				at,
				lines,
				title: (title !== null || lines.length === 0) && h.p.children(title ?? 'Changed'),
				opened: opened.includes(key),
				onToggle: onToggle(key),
				back:
					past === undefined ? undefined : { onPress: onBack(past, at), waits: waitsFor === past }
			};
		});
	};
};
