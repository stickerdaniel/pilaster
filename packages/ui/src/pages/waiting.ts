import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';
import { waitingText, type Waiting } from '#repo/core/internal';
import { routeTo } from './routes.ts';

interface Counted {
	readonly waiting?: number | undefined;
	readonly lenses?: readonly Counted[] | undefined;
}

const sumOf = (among: readonly Counted[]) =>
	among.reduce((sum, { waiting = 0 }) => sum + waiting, 0);

export const waitingIn = ({ waiting, lenses = [] }: Counted) => waiting ?? sumOf(lenses);

interface Entry {
	readonly entry: string;
	readonly lenses?: readonly Entry[];
}

export const withWaiting = <L extends Entry>(
	links: readonly L[],
	numbers: readonly Waiting[]
): readonly L[] => {
	if (numbers.length === 0) return links;
	const counts = new Map(
		numbers.flatMap(({ resource, lens, count }) =>
			count > 0 ? [[lens ? routeTo(resource, 'list', { lens })._tag : resource, count]] : []
		)
	);
	const counted = <E extends Entry>(link: E): E => {
		const waiting = counts.get(link.entry);
		return waiting === undefined ? link : { ...link, waiting };
	};
	return links.map((link) => {
		const { lenses } = link;
		return counted(lenses ? { ...link, lenses: lenses.map(counted) } : link);
	});
};

export const waitingMark = <Msg>(h: Html.H<Msg>, count: number, own: string) =>
	count > 0 && [
		' ',
		h.span
			.class(cn('shrink-0 text-center font-medium tabular-nums', own))
			.children(waitingText(count), h.span.class('sr-only').children(' waiting'))
	];

export const IN_ROW = '-mr-1 ml-auto min-w-5 px-1 text-xs';
export const AT_ICON =
	'absolute -top-2 right-0.5 h-4 min-w-4 rounded-full bg-background px-1 text-[0.6875rem] leading-4 text-foreground ring-1 ring-border';
