import * as Schema from 'effect/Schema';
import type { Html } from 'effect/ui/html';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	ArchiveIcon,
	ClippedText,
	Icon
} from '#repo/components/internal';
import { ARCHIVED_AT, showsArchived, type AnyResource } from '#repo/core/internal';
import { dayOn, pastDay, TextSkeleton } from '#repo/fields/internal';
import type { Column } from '../table/paged-table.ts';
import { capital, valuesOf, type AnyRow, type Kit, type State, type Values } from './kit.ts';

export const ARCHIVED = 'archived';
export const ARCHIVED_BY = 'archivedBy';

export const Side = Schema.Literals(['active', 'archived']);
export type Side = typeof Side.Type;

export const hasSides = (kit: Kit, person: string, filters: Values = {}) =>
	kit.seenBy(person).filters.includes(ARCHIVED) &&
	kit.field(ARCHIVED).as === ARCHIVED &&
	kit.deciding(person, filters).length === 0;

export const sideOf = (filters: {
	readonly archived?: readonly unknown[] | undefined;
}): Side | null => {
	const { archived = [false] } = filters;
	if (archived.length > 1) return null;
	return showsArchived({ archived }) ? 'archived' : 'active';
};

export const archivedTitle = ({ resource, title, noun }: Kit) =>
	resource.lens ? `Archived in ${title}` : `Archived ${noun.other}`;

export const searchOf = (side: Side) => ({
	[ARCHIVED]: side === 'archived' ? [true] : undefined,
	sort: undefined
});

export const sideLinks = <Msg>(
	h: Html.H<Msg>,
	{
		side,
		label,
		countOf,
		hrefOf,
		onPick
	}: {
		readonly side: Side | null;
		readonly label: string;
		readonly countOf: (side: Side) => number | undefined;
		readonly hrefOf: (side: Side) => string;
		readonly onPick: (side: Side) => Msg;
	}
) =>
	h.nav
		.class('flex gap-5 border-b text-sm font-medium')
		.attr('aria-label', label)
		.children(
			Side.literals.map((each) => {
				const count = countOf(each);
				return h.a
					.key(each)
					.class(
						'-mb-px flex h-10 items-center gap-1.5 rounded-t-sm border-b-2 border-transparent text-foreground/65 outline-hidden hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:border-foreground aria-[current=page]:text-foreground'
					)
					.attrs({ href: hrefOf(each), 'aria-current': each === side ? 'page' : undefined })
					.on(
						'click',
						({ shift, ctrl, alt, meta }) =>
							shift || ctrl || alt || meta ? undefined : onPick(each),
						{ preventDefault: true }
					)
					.children(
						each === 'archived' && Icon(h, ArchiveIcon, 'size-4 shrink-0'),
						capital(each),
						count !== undefined && [
							' ',
							h.span.class('font-normal tabular-nums').children(count.toLocaleString('en'))
						]
					);
			})
		);

const stampIn = (kit: Kit, { record, withheld }: State, person: string) => {
	const values = valuesOf(record);
	const seen = (field: string) =>
		kit.isHidden(field, person, values, withheld) ? undefined : values[field];
	const [at, by] = [seen(ARCHIVED_AT), seen(ARCHIVED_BY)];
	return {
		at: typeof at === 'number' ? at : undefined,
		by: typeof by === 'string' ? by : undefined
	};
};

export const archivedColumn = <Row extends AnyRow>(
	kit: Kit,
	{ sorts }: Pick<AnyResource, 'sorts'>,
	person: string
): Column<Row, string> => ({
	id: ARCHIVED_AT,
	title: 'Archived',
	width: 210,
	skeleton: (h) => TextSkeleton(h, '75%'),
	...(sorts.includes(ARCHIVED_AT) && { sort: ARCHIVED_AT }),
	cell: (h, row, now) => {
		const { at, by } = stampIn(kit, row, person);
		return h.div
			.class('flex min-w-0 gap-2')
			.children(
				h.span.class('shrink-0').children(at === undefined ? '-' : pastDay(at, now)),
				by !== undefined && ClippedText(h, by).class('text-muted-foreground')
			);
	}
});

export const archivedNote = <Msg>(
	h: Html.H<Msg>,
	kit: Kit,
	state: State & Pick<AnyRow, 'available'>,
	person: string
) => {
	const { at, by } = stampIn(kit, state, person);
	const back = kit.restoreOffer(state.available);
	const texts = [
		!kit.updateOffer(state.available) && 'It is read-only.',
		back && back.reason === undefined && 'Restore it to use it again.'
	].filter((text) => text !== false && text !== undefined);
	return Alert(h, { variant: 'default' })
		.class('bg-muted/50')
		.children(
			Icon(h, ArchiveIcon),
			AlertTitle(h).children(
				`Archived${by === undefined ? '' : ` by ${by}`}${at === undefined ? '' : ` on ${dayOn(at)}`}`
			),
			texts.length > 0 &&
				AlertDescription(h).class('text-muted-foreground').children(texts.join(' '))
		);
};
