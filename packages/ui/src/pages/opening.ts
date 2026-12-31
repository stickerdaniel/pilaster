import * as Effect from 'effect/Effect';
import { targetOf, type Opens } from '#repo/core/internal';
import { isFinal } from '../resource/resource-queries.ts';
import type { Places } from '../resource/panel-queries.ts';
import { lensOf } from './kit.ts';
import { readIn } from './navigation.ts';
import { NOT_FOUND, ownPageTo, parseRoute, routeTo, spotOf, type RouteValue } from './routes.ts';

interface Place {
	readonly title: string;
	readonly href: string;
	readonly mayOpen: (person: string) => boolean;
}

export const placeNamed = (
	{ routes, desks, ownPages }: Places,
	opens: Exclude<Opens, { readonly href: string }>
): Place | undefined => {
	if ('page' in opens) return ownPages.find(({ tag }) => tag === ownPageTo(opens.page)._tag);
	const { resourceName } = opens;
	const entry = desks.get(resourceName)?.entry;
	if (!entry) return undefined;
	if ('id' in opens)
		return {
			title: `the ${entry.resource.noun.one}`,
			href: routes.print(routeTo(resourceName, 'record', { id: opens.id })),
			mayOpen: (person) => entry.mayOpen(person, 'record')
		};
	const lens = lensOf(entry, opens.lens);
	return (
		lens && {
			title: lens.title,
			href: lens.listHref,
			mayOpen: (person) => lens.mayOpen(person, 'list')
		}
	);
};

const mayStandAt = ({ desks, ownPages }: Places, route: RouteValue, person: string) => {
	const spot = spotOf(route);
	if (!spot) return ownPages.find(({ tag }) => tag === route._tag)?.mayOpen(person) ?? true;
	const desk = desks.get(spot.resource);
	if (!desk) return false;
	const { entry } = desk;
	const { kit } = desk.pages();
	return {
		list: () => (lensOf(entry, spot.lens) ?? entry).mayOpen(person, 'list'),
		calendar: () => entry.calendarFor(person) !== undefined,
		import: () => entry.mayImport(person),
		record: () => entry.mayOpen(person, 'record'),
		new: () => kit.mayCreate(person),
		edit: () => entry.mayOpen(person, 'record') && kit.mayChange(person)
	}[spot.screen]();
};

const hrefOf = (places: Places, opens: Opens) => {
	if (!('href' in opens)) return placeNamed(places, opens)?.href;
	const target = targetOf(opens.title, opens.href);
	return target?.opens === 'here' ? target.href : undefined;
};

export const routeAfter = (places: Places, person: string, opens: Opens) =>
	Effect.gen(function* () {
		const href = hrefOf(places, opens);
		const route = href === undefined ? NOT_FOUND : parseRoute(places.routes, href);
		if (route._tag === NOT_FOUND._tag)
			return yield* Effect.as(
				Effect.logWarning(
					`An action opens ${JSON.stringify(opens)}, and the panel has no page there, so the person stays`
				),
				null
			);
		if (!mayStandAt(places, route, person)) return null;
		const read = readIn(route);
		const kit = read && places.desks.get(read.resource)?.pages().kit;
		if (!read || !kit) return route;
		return yield* kit.queries.ReadRecord.get({ id: read.id }).pipe(
			Effect.map((found) => found && route),
			Effect.catch((failure) => Effect.succeed(isFinal(failure) ? null : route))
		);
	});
