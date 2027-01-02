import * as Effect from 'effect/Effect';
import { Component, Mount, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	cn,
	dressIn,
	Field,
	FieldNotes,
	inColor,
	Input,
	leftOf,
	noteOf
} from '#repo/components/internal';
import type { Calendar } from '#repo/core/internal';
import { zoneHere } from '#repo/fields/internal';
import { SmallSurface } from '../action/small-surface.ts';
import { ownerOf, type Entry } from './entries.ts';
import { partsOf, withDay, withEnd, withStart, type EnteredTimes } from './entered-times.ts';
import type { Room } from './calendar-rooms.ts';
import { NO_ROOM } from './calendar-state.ts';
import type { FormInLook, InputNeeds, Look } from './record-form.ts';

const ROW = 'col-span-full';

const dress = dressIn(`
	[data-small-form] {
		[data-slot='field'] {
			gap: 8px;
		}
		[data-slot='textarea'] {
			min-height: 36px;
			padding-block: 7px;
		}
		[data-times] {
			column-gap: 8px;
		}
		@media (width >= 48rem) {
			[data-times] {
				grid-template-columns: 1.1fr 0.95fr 1.06fr;
			}
		}
		@media (width < 48rem) {
			[data-times] > :first-child {
				grid-column: 1 / -1;
			}
			[data-slot='textarea'],
			[data-slot='combobox-trigger'] {
				min-height: 40px;
			}
		}
	}
	[data-marked] [data-marks] [data-slot='combobox-trigger'] > span {
		&::before {
			flex: none;
			width: 8px;
			height: 8px;
			border-radius: 50%;
			background: var(--calendar);
			content: '';
		}
		&::after {
			flex: none;
			color: var(--muted-foreground);
			content: var(--note);
		}
	}
`);

const Dress = Mount.make('Dress', {}, ({ ownerDocument }: Element) =>
	Effect.sync(() => {
		dress(ownerDocument);
		return Component.noop;
	})
);

export const SmallFormBox = <Msg>(
	h: Html.H<Msg>,
	{ id, color, note }: Pick<Room, 'id' | 'color' | 'note'>
) =>
	h.div
		.key('new')
		.class('contents')
		.attrs({ 'data-small-form': '', 'data-marked': id === NO_ROOM ? undefined : '' })
		.style({ ...inColor(color), ...(note !== undefined && { '--note': JSON.stringify(note) }) })
		.onMount(Dress());

export const smallLookOf = ({ start, end, beside, name }: Calendar): Look => {
	const named = [start, end, beside, ...name];

	const timesOf = <Msg>(
		h: Html.H<Msg>,
		{ model, busy, idOf, onTyped }: FormInLook<Msg>,
		titles: { readonly start: string; readonly end: string }
	) => {
		const times = { start: model.drafts[start] ?? '', end: model.drafts[end] ?? '' };
		const [first, last] = [partsOf(times.start), partsOf(times.end)];
		const told = model.problems.filter(({ inputs }) =>
			inputs.some((id) => id === start || id === end)
		);
		const isUndated = first.day === '';
		const isUntimed = first.time === '' || last.time === '';
		const texts = isUndated
			? ['Enter a date.']
			: isUntimed
				? ['Enter a time.']
				: [...new Set(told.map(({ message }) => message))];
		const error = told.length === 0 ? undefined : texts.join(' ');
		const isWrong = (id: string) => told.some(({ inputs }) => inputs.includes(id));
		const zone = zoneHere();
		const about = [zone && leftOf(idOf(end)), error !== undefined && noteOf(idOf(start))]
			.filter(Boolean)
			.join(' ');
		const typed = (next: EnteredTimes) =>
			onTyped(
				{ input: start, draft: next.start, label: '' },
				{ input: end, draft: next.end, label: '' }
			);
		const input = (
			id: string,
			label: string,
			type: 'date' | 'time',
			value: string,
			isInvalid: boolean,
			onValue: (value: string) => Msg,
			read?: string
		) =>
			h.div
				.key(id)
				.class('min-w-0')
				.children(
					Field(
						h,
						{ id, label, read, invalid: isInvalid },
						Input(h, {
							class: cn(value === '' && 'text-muted-foreground', 'max-md:h-10'),
							props: { value },
							onUpdate: ({ value }) => onValue(value)
						}).attrs({
							id,
							type,
							readonly: busy ? '' : undefined,
							'aria-invalid': isInvalid ? 'true' : undefined,
							'aria-describedby': about || undefined
						})
					)
				);
		return h.div
			.key('times')
			.class(cn(ROW, 'grid grid-cols-2 gap-y-4'))
			.attr('data-times', '')
			.children(
				input(idOf('day'), 'Day', 'date', first.day, error !== undefined && isUndated, (day) =>
					typed(withDay(times, day))
				),
				input(
					idOf(start),
					titles.start,
					'time',
					first.time,
					error !== undefined && !isUndated && (isWrong(start) || first.time === ''),
					(time) => typed(withStart(times, time))
				),
				input(
					idOf(end),
					titles.end,
					'time',
					last.time,
					error !== undefined && !isUndated && (isWrong(end) || last.time === ''),
					(time) => typed(withEnd(times, time)),
					zone
				),
				error !== undefined && h.div.class(ROW).children(FieldNotes(h, { id: idOf(start), error }))
			);
	};

	const bodyOf = <Msg>(h: Html.H<Msg>, form: FormInLook<Msg>): View.Children<Msg, InputNeeds> => {
		const { model, entries, isOpen, inputOf } = form;
		const isShown = (entry: Entry) => {
			const { id } = entry.field;
			return (
				named.includes(ownerOf(entry)) ||
				model.suggested.includes(id) ||
				id in model.labels ||
				(!entry.optional && (model.base.drafts[id] ?? '') === '') ||
				model.problems.some(({ inputs }) => inputs.includes(id))
			);
		};
		const shown = entries.filter(isShown);
		const among = (id: string | undefined) => shown.filter((entry) => ownerOf(entry) === id);
		const [from, to] = [among(start)[0], among(end)[0]];
		const hasTimes = from && to && isOpen(start) && isOpen(end);
		const title = name.map((id) => among(id)).find((found) => found.length > 0) ?? [];
		const placed = [title, among(start), among(end), among(beside)].flat();
		const rest = shown.filter((entry) => !placed.includes(entry));
		const isHalf = ({ field }: Entry) => field.size === 'short';
		const lonely = rest.filter(isHalf).length % 2 === 1 ? rest.findLast(isHalf) : undefined;
		const box = (entry: Entry, isWide: boolean) =>
			h.div
				.key(entry.field.id)
				.class(cn('grid min-w-0', isWide && ROW))
				.attr('data-marks', ownerOf(entry) === beside ? '' : undefined)
				.children(inputOf(entry));
		return [
			h.div.class('grid grid-cols-2 gap-x-2 gap-y-4').children(
				title.map((entry) => box(entry, true)),
				hasTimes
					? timesOf(h, form, { start: from.field.title, end: to.field.title })
					: [from, to].map((entry) => entry && box(entry, true)),
				among(beside).map((entry) => box(entry, true)),
				rest.map((entry) => box(entry, !isHalf(entry) || entry === lonely))
			)
		];
	};

	return { Frame: SmallSurface, bodyOf };
};
