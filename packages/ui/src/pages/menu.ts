import { LayoutDashboardIcon, Table2Icon } from '#repo/components/internal';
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
			...lists.map(({ entry, icon = Table2Icon }) => ({
				label: entry.title,
				href: entry.listHref,
				active: spot?.resource === entry.resource.resourceName && !spot.lens,
				icon,
				group: entry.resource.group ?? '',
				lenses: entry.lenses
					.filter(({ mayOpen }) => mayOpen(person, 'list'))
					.map(({ title, listHref, resource }) => ({
						label: title,
						href: listHref,
						active: spot?.lens === resource.lens?.lensId
					}))
			})),
			...navigation.ownPagesFor(person).map((own) => ({
				label: own.title,
				href: own.href,
				active: own === open,
				icon: own.icon,
				group: own.group
			}))
		];
	};
