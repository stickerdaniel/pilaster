import {
	ArrowRightIcon,
	CalendarClockIcon,
	CircleAlertIcon,
	ExternalLinkIcon,
	LayoutDashboardIcon,
	LinkIcon,
	PencilIcon,
	PlusIcon,
	Table2Icon,
	ZapIcon,
	type IconData
} from '#repo/components/internal';
import {
	COPY_OF,
	folded,
	lineOf,
	namingOf,
	soughtIn,
	valueIn,
	type AnyAction,
	type Hit,
	type Target
} from '#repo/core/internal';
import { iconOf } from './action-icon.ts';
import type { Desk } from './desk.ts';
import {
	labelsOf,
	lineText,
	surfaceTitle,
	valuesOf,
	weighs,
	type AnyRow,
	type Kit
} from './kit.ts';
import type { Navigation } from './navigation.ts';
import { routeTo, type AnyRoutes } from './routes.ts';
import type { Here } from './search-here.ts';
import { listsFor } from './saved-views.ts';
import { isTeam, keyOf, type AnyView } from './view-store.ts';
import type { Searching } from './searching.ts';
import { hrefOf, listed } from './view-store.ts';

type Goal =
	| {
			readonly _tag: 'Link';
			readonly href: string;
			readonly opens: Target['opens'];
	  }
	| { readonly _tag: 'Act'; readonly action: string }
	| { readonly _tag: 'Try'; readonly resource: string };

export interface Row {
	readonly id: string;
	readonly title: string;
	readonly alias?: string;
	readonly lang?: string | undefined;
	readonly meta?: string;
	readonly verb?: string;
	readonly found?: string;
	readonly badge?: { readonly kit: Kit; readonly value: unknown };
	readonly icon: IconData;
	readonly goal: Goal;
	readonly isStale?: boolean;
	readonly waits?: boolean;
}

export interface Group {
	readonly id: string;
	readonly title: string;
	readonly context?: string;
	readonly rows: readonly Row[];
}

export interface Results {
	readonly groups: readonly Group[];
	readonly status: string;
	readonly hint: { readonly title: string; readonly text: string } | null;
}

const wordsIn = (text: string) => folded(text).split(/\s+/).filter(Boolean);

const fits = (typed: string) => {
	const words = wordsIn(typed);
	return ({ title, alias = '' }: Row) => {
		const names = folded(`${title} ${alias}`);
		return words.every((word) => names.includes(word));
	};
};

const link = (href: string, opens: Target['opens'] = 'here'): Goal => ({
	_tag: 'Link',
	href,
	opens
});

const FORM = { meta: 'Will open the form', verb: 'Open the form' };
const AT_ONCE = { meta: 'Will run at once', verb: 'Run' };
const ASKS = { meta: 'Will ask first when a record names it', verb: 'Run' };

const textIn = (kit: Kit, id: string, value: unknown, label: string | undefined) => {
	const shown = lineText(kit.field(id), value, label);
	return shown === '' ? [] : [shown];
};

export const searchRowsOf = (
	desks: ReadonlyMap<string, Desk>,
	routes: AnyRoutes,
	navigation: Navigation
) => {
	const entries = new Map([...desks].map(([name, { entry }]) => [name, entry]));
	const kitOf = (resource: string) => desks.get(resource)?.pages().kit;
	const newHref = (resource: string) => routes.print(routeTo(resource, 'new'));

	const linkRow = ({ title, href, opens }: Target): Row => ({
		id: `link ${title}`,
		title,
		icon: opens === 'here' ? LinkIcon : ExternalLinkIcon,
		goal: link(href, opens)
	});

	const onList = (kit: Kit, { resource, available }: Here, person: string): Group => {
		const create = kit.createOffer(available);
		return {
			id: 'here',
			title: 'On this list',
			rows: [
				...(create && create.reason === undefined
					? [
							{
								id: 'new',
								title: `New ${kit.noun.one}`,
								...FORM,
								icon: PlusIcon,
								goal: link(newHref(resource))
							}
						]
					: []),
				...kit.aloneOffers(available).flatMap(({ action, reason }): readonly Row[] =>
					reason === undefined
						? [
								{
									id: `act ${action.actionName}`,
									title: action.title,
									...(kit.runsAtOnce(action, { row: null, many: null }, person) ? AT_ONCE : FORM),
									icon: iconOf(kit, action, ZapIcon),
									goal: { _tag: 'Act', action: action.actionName }
								}
							]
						: []
				),
				...kit.links.map(linkRow)
			]
		};
	};

	const onRecord = (kit: Kit, row: AnyRow, available: object, person: string): Group => {
		const values = valuesOf(row.record);
		const { badge, line } = lineOf(kit.resource);
		const name = kit.titleOf(row, person);
		const { id } = row.record;
		const formOf = (action: AnyAction) => {
			if (action === kit.update) return routeTo(kit.resource.resourceName, 'edit', { id });
			return kit.isCopy(action.actionName)
				? routeTo(kit.resource.resourceName, 'new', { search: { [COPY_OF]: id } })
				: undefined;
		};
		const isNamed = namingOf(kit.resource, kit.setup.panel.resources).length > 0;
		return {
			id: 'here',
			title: `On this ${kit.noun.one}`,
			context: [...(badge === undefined ? [] : [badge]), ...line]
				.flatMap((id) => textIn(kit, id, values[id], labelsOf(row)[id]))
				.join(', '),
			rows: [
				...[...kit.mainOffers(available), ...kit.otherOffers(available, person)].flatMap(
					({ action, reason }): readonly Row[] => {
						if (reason !== undefined) return [];
						const form = formOf(action);
						return [
							{
								id: `act ${action.actionName}`,
								title: surfaceTitle(action, kit, name),
								alias: action.title,
								...(!form && kit.runsAtOnce(action, { row, many: null }, person)
									? isNamed && weighs(action)
										? ASKS
										: AT_ONCE
									: { ...FORM, meta: 'Will open the form here' }),
								icon: iconOf(kit, action, form ? PencilIcon : ZapIcon),
								goal: form ? link(routes.print(form)) : { _tag: 'Act', action: action.actionName }
							}
						];
					}
				),
				...kit.linksOn(row, person).map(linkRow)
			]
		};
	};

	const hereOf = (here: Here | null, person: string): Group | undefined => {
		const kit = here && kitOf(here.resource);
		if (!kit) return undefined;
		return here.row ? onRecord(kit, here.row, here.available, person) : onList(kit, here, person);
	};

	const pagesFor = (person: string): ReadonlyArray<Row & { readonly entry: string }> => {
		const boards = navigation.boardsFor(person);
		return [
			...boards.map(({ title, href }) => ({
				title: boards.length === 1 ? navigation.dashboardTitle(person) : title,
				entry: '',
				href,
				icon: LayoutDashboardIcon,
				group: ''
			})),
			...[...desks.values()]
				.filter(({ entry }) => entry.mayOpen(person, 'list'))
				.flatMap(({ entry, icon = Table2Icon }) => [
					{
						title: entry.title,
						entry: entry.resource.resourceName,
						href: entry.listHref,
						icon,
						group: entry.resource.group ?? ''
					},
					...[entry.calendarFor(person) ?? []].flat().map(({ title }) => ({
						title,
						entry: routeTo(entry.resource.resourceName, 'calendar')._tag,
						href: navigation.calendarHref(entry.resource.resourceName),
						icon: CalendarClockIcon,
						group: entry.title
					})),
					...entry.lenses
						.filter(({ mayOpen }) => mayOpen(person, 'list'))
						.map(({ title, listHref, resource: { resourceName, lens } }) => ({
							title,
							entry: routeTo(resourceName, 'list', { lens: lens?.lensId })._tag,
							href: listHref,
							icon,
							group: `Lens of ${entry.title}`
						}))
				]),
			...navigation.ownPagesFor(person).map((own) => ({ ...own, entry: own.tag }))
		].map(({ title, entry, href, icon, group }) => ({
			entry,
			id: `page ${href}`,
			title,
			meta: group,
			icon,
			goal: link(href)
		}));
	};

	const viewsFor = (person: string, views: readonly AnyView[]): readonly Row[] =>
		listsFor(entries, person, views).map(({ view, whole, list }) => ({
			id: `view ${keyOf(view)}`,
			title: view.name,
			alias: list.title,
			meta: `${isTeam(view) ? 'Shared view' : 'View'} of ${list.title}`,
			icon: desks.get(whole.resource.resourceName)?.icon ?? Table2Icon,
			goal: link(hrefOf(routes, list, person, view))
		}));

	const actionsFor = (person: string, here: Here | null): readonly Row[] =>
		[...desks].flatMap(([resource, { entry }]) => {
			if (!entry.mayOpen(person, 'list') || (here?.resource === resource && !here.row)) return [];
			const kit = kitOf(resource);
			if (!kit) return [];
			return [
				...(kit.mayCreate(person)
					? [
							{
								id: `new ${resource}`,
								title: `New ${kit.noun.one}`,
								...FORM,
								icon: PlusIcon,
								goal: link(newHref(resource))
							}
						]
					: []),
				...kit.aloneFor(person).map((action) => ({
					id: `alone ${resource} ${action.actionName}`,
					title: action.title,
					meta: `Will open the list of ${kit.noun.other} first`,
					icon: iconOf(kit, action, ZapIcon),
					goal: link(entry.listHref)
				}))
			];
		});

	const lineIn = (kit: Kit, hit: Hit, term: string) => {
		const { line, searched } = lineOf(kit.resource);
		const textAt = (id: string) => textIn(kit, id, valueIn(kit.resource, hit, id), hit.labels[id]);
		const shown = line.flatMap(textAt);
		const told = [hit.title ?? '', ...shown].map(folded);
		const untold = soughtIn(term).filter((word) => !told.some((text) => text.includes(word)));
		const texts = untold.length > 0 ? searched.flatMap(textAt) : [];
		const reasons = new Set(
			untold.flatMap((word) => texts.find((text) => folded(text).includes(word)) ?? [])
		);
		return [...reasons, ...shown].join(', ');
	};

	const recordsIn = ({ stands, term, groups }: Searching): readonly Group[] => {
		const isStale = stands !== 'answered';
		return groups.flatMap(({ resource, title, hits, all }) => {
			const kit = kitOf(resource);
			if (!kit) return [];
			const icon = desks.get(resource)?.icon ?? Table2Icon;
			const badge = lineOf(kit.resource).badge;
			return [
				{
					id: `records ${resource}`,
					title,
					rows: [
						...hits.map(({ hit, href }): Row => {
							const value = badge && valueIn(kit.resource, hit, badge);
							return {
								id: `record ${resource} ${hit.id}`,
								title: hit.title ?? hit.id,
								lang: hit.title === null ? undefined : kit.langOf(hit.title),
								meta: lineIn(kit, hit, term),
								found: term,
								icon,
								...(value !== undefined && { badge: { kit, value } }),
								goal: link(href),
								isStale
							};
						}),
						...(all
							? [
									{
										id: `all ${resource}`,
										title: all.text,
										icon: ArrowRightIcon,
										goal: link(all.href),
										isStale
									}
								]
							: [])
					]
				}
			];
		});
	};

	const lateIn = ({ stands, unanswered }: Searching): readonly Group[] =>
		unanswered.map(({ resource, title, isAsking }) => ({
			id: `late ${resource}`,
			title,
			rows: [
				{
					id: `try ${resource}`,
					title: isAsking ? `Searching ${title}...` : `${title} did not answer.`,
					icon: CircleAlertIcon,
					goal: { _tag: 'Try', resource },
					isStale: isAsking || stands !== 'answered',
					waits: isAsking
				}
			]
		}));

	const statusOf = (typed: string, searching: Searching, groups: readonly Group[]) => {
		const { stands, unanswered } = searching;
		if (typed === '') return '';
		if (stands === 'asking') return 'Searching...';
		if (stands === 'failed') return 'No answer from the server, asking again...';
		const matches =
			groups.flatMap(({ rows }) => rows).length +
			searching.groups.reduce((sum, { count }) => sum + count, 0);
		const namesOf = (asking: boolean) =>
			listed(unanswered.filter(({ isAsking }) => isAsking === asking).map(({ title }) => title));
		const lost = namesOf(false);
		const late = namesOf(true);
		return [
			matches > 0 && `${matches.toLocaleString('en')} ${matches === 1 ? 'match' : 'matches'}`,
			lost !== '' && `${lost} did not answer`,
			late !== '' && `still searching ${late}`
		]
			.filter(Boolean)
			.join(', ')
			.replace(/^still/, 'Still');
	};

	return (given: {
		readonly person: string;
		readonly here: Here | null;
		readonly typed: string;
		readonly searching: Searching;
		readonly recent: readonly string[];
		readonly views: readonly AnyView[];
	}): Results => {
		const { person, here, searching } = given;
		const typed = given.typed.trim();
		const isFit = fits(typed);
		const own = hereOf(here, person);
		const pages = pagesFor(person);
		const opened = given.recent.flatMap(
			(recent) => pages.find(({ entry }) => entry === recent) ?? []
		);
		const known = [
			...(own ? [{ ...own, rows: own.rows.filter(isFit) }] : []),
			...(typed === ''
				? [
						{ id: 'recent', title: 'Recently opened', rows: opened },
						{ id: 'pages', title: 'Pages', rows: pages.filter((row) => !opened.includes(row)) }
					]
				: [
						{
							id: 'pages',
							title: 'Pages and actions',
							rows: [...pages, ...actionsFor(person, here)].filter(isFit)
						},
						{
							id: 'views',
							title: 'Saved views',
							rows: viewsFor(person, given.views).filter(isFit)
						}
					])
		].filter(({ rows }) => rows.length > 0);
		const groups = [...known, ...recordsIn(searching), ...lateIn(searching)];
		const { stands, unanswered } = searching;
		const isNothing =
			stands === 'answered' &&
			known.length + searching.groups.length === 0 &&
			unanswered.length === 0;
		const isShort = typed !== '' && stands === 'idle' && groups.length === 0;
		return {
			groups,
			status: statusOf(typed, searching, known),
			hint: isNothing
				? {
						title: `No match for "${typed}"`,
						text: 'Check the spelling, or type fewer letters.'
					}
				: isShort
					? { title: 'Type one more letter', text: 'Two letters will search the records.' }
					: null
		};
	};
};
