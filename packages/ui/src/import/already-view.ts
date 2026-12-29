import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Checkbox, RadioGroup } from '#repo/components/internal';
import { unguarded } from '#repo/core/internal';
import type { Kit } from '../pages/kit.ts';
import type { Book, Change, Summary, Treatment } from './book.ts';
import { counted, number, sectionOf, verdictOf } from './frame.ts';
import { ownerIn } from './takes.ts';

const titleOf = (
	{ counts, already: { met, before, asNew } }: Summary,
	{ one, other }: Kit['noun']
) => {
	const others = met + asNew - before;
	const exist = (count: number) =>
		count === 1 ? `is a ${one} that exists` : `are ${other} that exist`;
	if (before === 0) {
		const fresh =
			counts.new === 0 ? '' : `, ${number(counts.new)} ${counts.new === 1 ? 'is' : 'are'} new`;
		return `${counted(others, 'row')} ${exist(others)}${fresh}`;
	}
	const went = `${counted(before, 'row')} of this file went in before`;
	return others === 0 ? went : `${went}, and ${number(others)} more ${exist(others)}`;
};

const changeIn = ({ columns, takes }: Book, { field, cells: own, checked }: Change) => {
	const { record, labels, values } = checked;
	const bound = takes.field(field);
	const today = bound.text({ value: record?.[field] ?? null, label: labels[field] });
	const isShown = field in values && bound.kind !== 'relation' && bound.kind !== 'relations';
	const cells = columns.flatMap(({ at, target }) =>
		target && ownerIn(target) === field ? [unguarded(own[at] ?? '')] : []
	);
	const next = isShown ? bound.text({ value: values[field] }) : cells.join(', ');
	return [today, next].map((text) => (text === '' ? 'empty' : text)) as [string, string];
};

export const alreadySection = <Msg>(
	h: Html.H<Msg>,
	{
		book,
		summary,
		noun,
		mayChange,
		onTreat,
		onTick
	}: {
		readonly book: Book;
		readonly summary: Summary;
		readonly noun: Kit['noun'];
		readonly mayChange: boolean;
		readonly onTreat: (way: Treatment) => Msg;
		readonly onTick: (ticked: { readonly field: string; readonly isTicked: boolean }) => Msg;
	}
): View.Content<Msg> => {
	const { counts, already } = summary;
	const { met, before, asNew, mayBeNew, changes } = already;
	const { one, other } = noun;
	const [count, fresh] = [met + asNew, counts.new - asNew];
	const isOne = count === 1;
	const { way } = book;
	const them = isOne ? 'it' : 'them';
	const their = isOne ? `Its ${one}` : `Their ${other}`;
	const stays = `${their} ${isOne ? 'stays as it is' : 'stay as they are'}.`;
	const items: ReadonlyArray<{
		readonly value: Treatment;
		readonly label: string;
		readonly text: string;
	}> = [
		{
			value: 'leaveOut',
			label: `Leave ${them} out`,
			text:
				before > 0 || fresh === 0
					? stays
					: `Only the ${fresh === 1 ? 'new row goes' : `${number(fresh)} new rows go`} in.`
		},
		...(mayChange
			? [
					{
						value: 'change' as const,
						label: `Change ${them}`,
						text:
							way === 'change'
								? 'Only the fields with a tick change.'
								: `${their} ${isOne ? 'takes' : 'take'} the values of the file.`
					}
				]
			: []),
		...(mayBeNew > 0
			? [
					{
						value: 'asNew' as const,
						label: `Bring ${them} in as new`,
						text: `Makes ${counted(mayBeNew, `more ${one}`, `more ${other}`)}, for example after you archived the first ${mayBeNew === 1 ? 'one' : 'ones'}.`
					}
				]
			: [])
	];
	const ticks = () =>
		h.div
			.key('ticks')
			.class('pt-4')
			.children(
				changes.length === 0
					? h.p
							.class('text-pretty text-muted-foreground')
							.children('The file has the values that are there. Nothing changes.')
					: [
							h.ul
								.class('rounded-md border')
								.attr('aria-label', 'Fields that change')
								.children(
									changes.map((change) => {
										const { field, rows } = change;
										const [today, next] = changeIn(book, change);
										const title = book.takes.titleOf(field);
										return h.li
											.key(field)
											.class(
												'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-t px-3 py-0.5 first:border-t-0 @max-[44rem]:pb-2 @min-[44rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1.2fr)]'
											)
											.children(
												Checkbox(h, {
													label: title,
													class: 'min-w-0 max-md:min-h-10',
													checked: !book.unticked.has(field),
													readonly: false,
													onToggle: ({ checked }) => onTick({ field, isTicked: checked })
												}),
												h.span
													.class('text-muted-foreground tabular-nums')
													.children(`changes in ${counted(rows, 'row')}`),
												h.span
													.class(
														'min-w-0 truncate tabular-nums @max-[44rem]:col-span-2 @max-[44rem]:pl-6 @min-[44rem]:text-right'
													)
													.attr('title', `${today} → ${next}`)
													.children(
														h.span.class('text-muted-foreground').children(today),
														h.span.class('sr-only').children(' becomes '),
														h.span.attr('aria-hidden', 'true').children(' → '),
														next
													)
											);
									})
								),
							h.p
								.class('pt-3 text-pretty text-muted-foreground')
								.children(
									'A spreadsheet can rewrite cells that nobody touched. Take the tick away from a field you did not change.'
								)
						]
			);
	return sectionOf(
		h,
		{ key: 'already', title: 'Already in' },
		verdictOf(h, titleOf(summary, noun)),
		h.div
			.key('ways')
			.class('pt-4')
			.children(
				items.length === 1
					? h.p.class('text-pretty text-muted-foreground').children(stays)
					: RadioGroup(h, {
							label: 'What happens to these rows',
							value: way,
							items,
							onPick: (picked) => onTreat(picked as Treatment)
						})
			),
		way === 'change' && ticks()
	);
};
