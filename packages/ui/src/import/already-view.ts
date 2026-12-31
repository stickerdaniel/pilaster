import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Checkbox, RadioGroup } from '#repo/components/internal';
import { unguarded } from '#repo/core/internal';
import type { Kit } from '../pages/kit.ts';
import {
	followingText,
	textAt,
	type Book,
	type Change,
	type Summary,
	type Treatment
} from './book.ts';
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

export const changeIn = (
	book: Book,
	{ field, isFollowing, cells: own, checked }: Change
): readonly [string, string] => {
	const { columns, takes } = book;
	const { values } = checked;
	const bound = takes.field(field);
	const today = textAt(book, field, checked);
	const isShown = field in values && bound.kind !== 'relation' && bound.kind !== 'relations';
	const cells = columns.flatMap(({ at, target }) =>
		target && ownerIn(target) === field ? [unguarded(own[at] ?? '')] : []
	);
	const written = isShown ? bound.text({ value: values[field] }) : cells.join(', ');
	return [today, isFollowing ? followingText(book, field, checked) : written];
};

export const fateOf = ({ isFollowing, rows }: Change, next: string) =>
	`will ${!isFollowing ? 'change' : next === '' ? 'be emptied' : 'be set'} in ${counted(rows, 'row')}`;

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
	const { met, before, asNew, mayBeNew, stuck, changes, following } = already;
	const { one, other } = noun;
	const [count, fresh] = [met + asNew, counts.new - asNew];
	const isOne = count === 1;
	const { way } = book;
	const them = isOne ? 'it' : 'them';
	const their = isOne ? `Its ${one}` : `Their ${other}`;
	const stays = `${their} will stay as ${isOne ? 'it is' : 'they are'}.`;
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
					: `Only the ${fresh === 1 ? 'new row' : `${number(fresh)} new rows`} will go in.`
		},
		...(mayChange
			? [
					{
						value: 'change' as const,
						label: `Change ${them}`,
						text:
							way === 'change'
								? 'Only the fields with a tick will change.'
								: `${their} will take the values of the file.`
					}
				]
			: []),
		...(mayBeNew > 0
			? [
					{
						value: 'asNew' as const,
						label: `Bring ${them} in as new`,
						text: `Will make ${counted(mayBeNew, `more ${one}`, `more ${other}`)}, for example after you archived the first ${mayBeNew === 1 ? 'one' : 'ones'}.`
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
							.children(
								stuck === 0
									? 'The file has the values that are there. Nothing will change.'
									: `Nothing will change until you correct ${counted(stuck, 'row')} below.`
							)
					: [
							h.ul
								.class('rounded-md border')
								.attr('aria-label', 'Fields that will change')
								.children(
									[...changes, ...following].map((change) => {
										const { field, isFollowing } = change;
										const texts = changeIn(book, change);
										const [today, next] = texts.map((text) => text || 'empty');
										const title = book.takes.titleOf(field);
										return h.li
											.key(isFollowing ? `following ${field}` : field)
											.class(
												'flex flex-wrap items-center gap-x-4 border-t px-3 py-0.5 first:border-t-0'
											)
											.children(
												isFollowing
													? h.span
															.class('min-w-0 py-1.5 pl-6 max-md:flex-1 md:w-48')
															.children(title)
													: Checkbox(h, {
															label: title,
															class: 'min-w-0 max-md:min-h-11 max-md:flex-1 md:w-48',
															checked: !book.unticked.has(field),
															readonly: false,
															onToggle: ({ checked }) => onTick({ field, isTicked: checked })
														}),
												h.span
													.class('text-muted-foreground tabular-nums')
													.children(fateOf(change, texts[1])),
												h.span
													.class(
														'min-w-0 flex-1 truncate pl-6 tabular-nums max-md:basis-full max-md:pb-1 md:text-right'
													)
													.attr('title', `${today} → ${next}`)
													.children(
														h.span.class('text-muted-foreground').children(today),
														h.span.class('sr-only').children(' will become '),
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
