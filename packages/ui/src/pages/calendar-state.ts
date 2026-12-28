import { isDay, type Calendar } from '#repo/core/internal';
import type { CalendarView } from '#repo/components/internal';
import type { Choice } from './person-store.ts';
import type { RouteValue } from './routes.ts';

const VIEWS: readonly CalendarView[] = ['day', 'week', 'month'];
const NO_TICK = 'none';
export const NO_ROOM = '';

export interface Ticks {
	readonly only: boolean;
	readonly ids: readonly string[];
}

export interface CalendarState {
	readonly view: CalendarView;
	readonly day: string;
	readonly ticks: Ticks;
}

export const EVERY: Ticks = { only: false, ids: [] };
export const NONE: Ticks = { only: true, ids: [] };

const viewOf = (value: unknown) => VIEWS.find((view) => view === value);
const idsOf = (value: unknown) =>
	Array.isArray(value) ? value.filter((id) => typeof id === 'string') : undefined;
const dayOf = (value: unknown) =>
	typeof value === 'string' && isDay(value) && value >= '1900' && value < '2200'
		? value
		: undefined;

export const keptKey = (resourceName: string) => `calendar.${resourceName}`;

const keptState = (kept: Choice | undefined) => {
	const { view, only, ids } = typeof kept === 'object' ? kept : {};
	return {
		view: viewOf(view) ?? 'week',
		ticks: { only: only === true, ids: idsOf(ids) ?? [] }
	};
};

const ticksIn = (search: RouteValue['search'], beside: Calendar['beside']): Ticks => {
	const [only, without] = [idsOf(beside && search[beside]), idsOf(search['without'])];
	if (only) return { only: true, ids: only.filter((id) => id !== NO_TICK) };
	return { only: false, ids: without ?? [] };
};

export const stateIn = (
	search: RouteValue['search'],
	{ beside }: Pick<Calendar, 'beside'>,
	kept: Choice | undefined,
	today: string
): CalendarState => {
	const view = viewOf(search['view']);
	const day = dayOf(search['day']) ?? today;
	return view ? { view, day, ticks: ticksIn(search, beside) } : { ...keptState(kept), day };
};

export const isWritten = (search: RouteValue['search']) => viewOf(search['view']) !== undefined;

export const addressFor = (
	{ view, day, ticks: { only, ids } }: CalendarState,
	{ beside }: Pick<Calendar, 'beside'>
): RouteValue['search'] => ({
	view,
	day,
	...(beside && {
		[beside]: only ? (ids.length > 0 ? ids : [NO_TICK]) : undefined,
		without: !only && ids.length > 0 ? ids : undefined
	})
});

export const choiceOf = ({ view, ticks }: CalendarState) => ({ view, ...ticks });

export const isKept = (state: CalendarState, kept: Choice | undefined) =>
	kept !== undefined &&
	JSON.stringify(choiceOf(state)) ===
		JSON.stringify(choiceOf({ ...keptState(kept), day: state.day }));

export const isTicked = ({ only, ids }: Ticks, id: string) => ids.includes(id) === only;

export const tickedAfter = (
	{ only, ids }: Ticks,
	id: string,
	known: readonly string[],
	complete: boolean
): Ticks => {
	const next = ids.includes(id) ? ids.filter((each) => each !== id) : [...ids, id];
	const isWhole = only && complete && known.every((each) => next.includes(each));
	return isWhole ? EVERY : { only, ids: next };
};
