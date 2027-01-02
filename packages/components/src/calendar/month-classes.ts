import { cn } from '../shadcn/utils.ts';
import { calendar, calendarGrid } from '../shadcn/vega/calendar.ts';

export {
	calendarMonth as MONTH,
	calendarRangeEnd as RANGE_END,
	calendarRangeMiddle as RANGE_MIDDLE,
	calendarRangeStart as RANGE_START,
	calendarStep as STEP,
	calendarWeek as WEEK,
	calendarWeekday as WEEKDAY,
	calendarWeekdays as WEEKDAYS
} from '../shadcn/vega/calendar.ts';

export const CALENDAR = cn(calendar, 'bg-transparent p-0');

export const GRID = cn(calendarGrid, 'block');
