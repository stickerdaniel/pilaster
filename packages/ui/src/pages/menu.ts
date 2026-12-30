import { CalendarClockIcon, LayoutDashboardIcon, Table2Icon } from '#repo/components/internal';
import type { MenuLink } from '../menu-rows.ts';
import type { Desk } from './desk.ts';
import type { Navigation } from './navigation.ts';
import { routeTo, spotOf, type RouteValue } from './routes.ts';

export const menuOf =
	(navigation: Navigation, desks: ReadonlyMap<string, Desk>) =>
	(page: RouteValue, person: string): readonly MenuLink[] => {
		const boards = navigation.boardsFor(person).slice(0, 1);
		const lists = [...desks.values()].filter(
			({ entry }) => entry.resource.inMenu && entry.mayOpen(person, 'list')
		);
		const open = navigation.ownPageAt(page, person);
		const spot = spotOf(page);
		return [
			...boards.map(({ href }) => ({
				label: navigation.dashboardTitle(person),
				entry: '',
				href,
				active: navigation.boardAt(page) !== undefined,
				icon: LayoutDashboardIcon,
				group: ''
			})),
			...lists.flatMap(({ entry, icon = Table2Icon }) => {
				const { resourceName, group = '', pinned, alsoCalled } = entry.resource;
				const isHere = spot?.resource === resourceName;
				const calendar = entry.calendarFor(person);
				return [
					{
						label: entry.title,
						entry: resourceName,
						href: entry.listHref,
						active: isHere && !spot.lens && spot.screen !== 'calendar',
						icon,
						group,
						pinned,
						alsoCalled,
						lenses: entry.lenses
							.filter(({ mayOpen }) => mayOpen(person, 'list'))
							.map(({ title, listHref, resource }) => ({
								label: title,
								entry: routeTo(resourceName, 'list', { lens: resource.lens?.lensId })._tag,
								href: listHref,
								active: spot?.lens === resource.lens?.lensId
							}))
					},
					...(calendar
						? [
								{
									label: calendar.title,
									entry: routeTo(resourceName, 'calendar')._tag,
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
				entry: own.tag,
				href: own.href,
				active: own === open,
				icon: own.icon,
				group: own.group
			}))
		];
	};
