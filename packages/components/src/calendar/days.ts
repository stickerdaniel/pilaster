const DAY = 86_400_000;
const WEEK = 7;
const MINUTE = 60_000;

const startOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayAt = (at: number) => new Date(at).toISOString().slice(0, 10);

export type CalendarView = 'day' | 'week' | 'month';

export const daysAfter = (day: string, count: number) => dayAt(startOf(day) + count * DAY);

const monthsAfter = (day: string, count: number) => {
	const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
	const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
	return dayAt(Date.UTC(year, month - 1 + count, Math.min(date, last)));
};

export const mondayOf = (day: string) =>
	daysAfter(day, -((new Date(startOf(day)).getUTCDay() + WEEK - 1) % WEEK));

export const weekFrom = (monday: string) =>
	Array.from({ length: WEEK }, (_, index) => daysAfter(monday, index));

export const mondaysIn = (day: string) => {
	const month = day.slice(0, 7);
	const mondays: string[] = [];
	for (
		let monday = mondayOf(`${month}-01`);
		monday.slice(0, 7) <= month;
		monday = daysAfter(monday, WEEK)
	)
		mondays.push(monday);
	return mondays;
};

export const daysIn = (view: CalendarView, day: string) => {
	if (view === 'day') return [day];
	return view === 'week' ? weekFrom(mondayOf(day)) : mondaysIn(day).flatMap(weekFrom);
};

export const stepFrom = (view: CalendarView, day: string, by: number) => {
	if (view === 'month') return monthsAfter(day, by);
	return daysAfter(day, view === 'week' ? by * WEEK : by);
};

export interface Wall {
	readonly day: string;
	readonly minute: number;
}

export const wallAt = (at: number): Wall => {
	const wall = at - new Date(at).getTimezoneOffset() * MINUTE;
	const day = dayAt(wall);
	return { day, minute: Math.floor((wall - startOf(day)) / MINUTE) };
};

export const instantOf = (day: string, minute = 0) => {
	const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
	return new Date(year, month - 1, date, 0, minute).getTime();
};
