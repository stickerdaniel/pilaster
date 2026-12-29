import { wallAt } from './days.ts';
import {
	columnsIn,
	ENTRY,
	ghostsOf,
	isBar,
	liftedAs,
	mayTake,
	movedAs,
	daysTo,
	removeAfterDraw,
	timeOf,
	type Column,
	type Dragged,
	type Ghosts,
	type Going
} from './ghosts.ts';
import { blocksOn } from './layout.ts';
import { extended, movedByDays, movedTo, shifted } from './moves.ts';
import { spokenSpan } from './times.ts';

const WAYS: { readonly [key in string]?: 1 | -1 } = {
	ArrowUp: -1,
	ArrowDown: 1,
	ArrowLeft: -1,
	ArrowRight: 1
};
const PLACES = ['Enter', ' '];
const LIFTED =
	'Lifted. The arrows move it, Shift with the arrows up and down changes its end, Enter places it, Escape puts it back.';

const steppedTo = (
	source: HTMLElement,
	{ time, column }: Going,
	{ key, shiftKey }: KeyboardEvent,
	columns: readonly Column[]
): Going | undefined => {
	const by = WAYS[key];
	if (!by) return undefined;
	const index = columns.findIndex((each) => each.key === column);
	const isAside = key === 'ArrowLeft' || key === 'ArrowRight';
	if (isAside) {
		const [own, next] = [columns[index], columns[index + by]];
		if (shiftKey || !own || !next || !mayTake(source, next)) return undefined;
		const days = daysTo(own.day, next.day);
		const { day, minute } = wallAt(time.from);
		const start = { day, minute: minute + days * 1440 };
		return {
			time: isBar(source) ? movedByDays(time, days) : movedTo(time, start),
			column: next.key
		};
	}
	if (isBar(source)) return undefined;
	const next = shiftKey ? extended(time, by) : shifted(time, by);
	const isSeen = columns.some(({ day }) => blocksOn(day, [{ id: '', ...next }]).length > 0);
	return isSeen ? { time: next, column } : undefined;
};

export const liftIn = (
	region: HTMLElement,
	signal: AbortSignal,
	offer: (dragged: Dragged) => void
) => {
	let lifted:
		| { readonly source: HTMLElement; readonly ghosts: Ghosts; readonly from: Going; going: Going }
		| undefined;
	const say = (text: string) => {
		const said = region.parentElement?.querySelector('[data-slot=calendar-said]');
		if (said) said.textContent = text;
	};
	const show = (columns: readonly Column[]) => {
		if (!lifted) return;
		const { source, going, ghosts } = lifted;
		ghosts.draw(going, columns)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		const place = columns.find(({ key }) => key === going.column)?.name ?? source.dataset['place'];
		return [spokenSpan(going.time), place].filter(Boolean).join(', ');
	};
	const putBack = (says: string) => {
		lifted?.ghosts.remove();
		lifted = undefined;
		say(says);
	};
	addEventListener(
		'keydown',
		(event) => {
			const { target, key, ctrlKey, metaKey, altKey } = event;
			if (!(target instanceof Element) || !region.contains(target) || ctrlKey || metaKey || altKey)
				return;
			const source = target.closest<HTMLElement>(ENTRY);
			const isLift = key === ' ' && !lifted && source?.dataset['moves'] !== undefined;
			if (!source || (!lifted && !isLift) || key === 'Tab') return;
			event.preventDefault();
			event.stopImmediatePropagation();
			const columns = columnsIn(region);
			if (!lifted) {
				const column = source.dataset['in'] ?? '';
				const from = { time: timeOf(source), column };
				lifted = { source, ghosts: ghostsOf(region, source), from, going: from };
				offer(liftedAs(source));
				show(columns);
				return say(LIFTED);
			}
			if (key === 'Escape') return putBack('Put back.');
			if (PLACES.includes(key)) {
				const { ghosts, from, going } = lifted;
				const dropped = movedAs(source, from, going);
				if (!dropped) return putBack('Put back.');
				lifted = undefined;
				say('');
				offer(dropped);
				return removeAfterDraw(ghosts);
			}
			const next = steppedTo(source, lifted.going, event, columns);
			if (!next) return;
			lifted.going = next;
			say(show(columns) ?? '');
		},
		{ capture: true, signal }
	);
	region.addEventListener(
		'keyup',
		(event) => {
			const { target, key } = event;
			const source = target instanceof Element && target.closest<HTMLElement>(ENTRY);
			if (key === ' ' && source && source.dataset['moves'] !== undefined) event.preventDefault();
		},
		{ capture: true, signal }
	);
	region.addEventListener('focusout', () => lifted && putBack('Put back.'), { signal });
	return () => lifted?.ghosts.remove();
};
