import { CalendarClockIcon, LayoutDashboardIcon, Table2Icon } from '#repo/components/internal';
import type { Desk } from './desk.ts';
import type { Navigation } from './navigation.ts';
import { spotOf, type RouteValue } from './routes.ts';

export const menuOf =
	(navigation: Navigation, desks: ReadonlyMap<string, Desk>) =>
	(page: RouteValue, person: string) => {
		const boards = navigation.boardsFor(person).slice(0, 1);
		const lists = [...desks.values()].filter(
			({ entry }) => entry.resource.inMenu && entry.mayOpen(person, 'list')
		);
		const open = navigation.ownPageAt(page, person);
		const spot = spotOf(page);
		return [
			...boards.map(({ href }) => ({
				label: navigation.dashboardTitle(person),
				href,
				active: navigation.boardAt(page) !== undefined,
				icon: LayoutDashboardIcon,
				group: ''
			})),
			...lists.flatMap(({ entry, icon = Table2Icon }) => {
				const { resourceName, group = '' } = entry.resource;
				const isHere = spot?.resource === resourceName;
				const calendar = entry.calendarFor(person);
				return [
					{
						label: entry.title,
						href: entry.listHref,
						active: isHere && !spot.lens && spot.screen !== 'calendar',
						icon,
						group,
						lenses: entry.lenses
							.filter(({ mayOpen }) => mayOpen(person, 'list'))
							.map(({ title, listHref, resource }) => ({
								label: title,
								href: listHref,
								active: spot?.lens === resource.lens?.lensId
							}))
					},
					...(calendar
						? [
								{
									label: calendar.title,
									href: navigation.calendarHref(resourceName),
									active: isHere && spot.screen === 'calendar',
									icon: CalendarClockIcon,
									group
								}
							]
						: [])
				];
			}),
			...navigation.ownPagesFor(person).map((own) => ({
				label: own.title,
				href: own.href,
				active: own === open,
				icon: own.icon,
				group: own.group
			}))
		];
	};
