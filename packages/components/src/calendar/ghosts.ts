import type { Moved } from './entry.ts';
import { barsIn, blocksOn, type Span } from './layout.ts';
import type { Time } from './moves.ts';
import { spanText } from './times.ts';

export const PX = 0.8;
export const ENTRY = '[data-slot=calendar-entry]';
const SHORT = 36;

export type Dragged =
	| ({ readonly _tag: 'Lifted' } & Pick<Moved, 'id'>)
	| ({ readonly _tag: 'Moved' } & Moved)
	| ({ readonly _tag: 'Drew' } & Omit<Moved, 'id'>);

export interface Column {
	readonly key: string;
	readonly day: string;
	readonly name: string | undefined;
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly node: HTMLElement;
}

export interface Going {
	readonly time: Time;
	readonly column: string;
}

export const columnsIn = (region: Element): readonly Column[] =>
	[...region.querySelectorAll<HTMLElement>('[data-column]')].map((node) => {
		const { left, right, top } = node.getBoundingClientRect();
		const { column: key = '', day = '', name } = node.dataset;
		return { key, day, name, left, right, top, node };
	});

export const timeOf = ({ dataset: { from, to } }: HTMLElement): Time => ({
	from: Number(from),
	to: Number(to)
});

export const isBar = (source: HTMLElement) => source.closest('[data-bars]') !== null;

export const daysTo = (from: string, to: string) =>
	Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const isSame = (one: Going, other: Going) =>
	one.column === other.column && one.time.from === other.time.from && one.time.to === other.time.to;

export const mayTake = ({ dataset }: HTMLElement, { name, node }: Column) =>
	name === undefined || (dataset['moves'] === 'anywhere' && node.dataset['closed'] === undefined);

const idOf = ({ dataset: { entry = '' } }: HTMLElement) => entry;

export const liftedAs = (source: HTMLElement): Dragged => ({ _tag: 'Lifted', id: idOf(source) });

export const movedAs = (
	source: HTMLElement,
	before: Going,
	{ time, column }: Going
): Dragged | undefined =>
	isSame(before, { time, column })
		? undefined
		: { _tag: 'Moved', id: idOf(source), ...time, column };

const partOf = (className: string, text: string) => {
	const part = document.createElement('span');
	part.className = className;
	part.textContent = text;
	return part;
};

const ghostOf = (source: HTMLElement | undefined) => {
	const ghost = document.createElement('div');
	ghost.className =
		'calendar-entry pointer-events-none absolute left-0 z-50 flex w-full overflow-hidden rounded-sm pr-0.5 pl-2 text-left text-xs';
	ghost.style.boxShadow =
		'0 0 0 1px var(--background), 0 4px 6px -1px #0000001a, 0 2px 4px -2px #0000001a';
	ghost.dataset['slot'] = 'calendar-ghost';
	ghost.setAttribute('aria-hidden', 'true');
	const color = source?.style.getPropertyValue('--calendar');
	ghost.style.setProperty('--calendar', color || 'var(--calendar-0)');
	const title = source?.dataset['title'];
	ghost.append(
		...(title ? [partOf('truncate font-medium', title)] : []),
		partOf('shrink-0 tabular-nums', '')
	);
	return ghost;
};

export const ghostsOf = (region: HTMLElement, source: HTMLElement | undefined) => {
	const drawn: HTMLElement[] = [];
	const isAbove = source !== undefined && isBar(source);
	const inHours = (span: Span, among: readonly Column[]) =>
		among.flatMap(({ node, day }) =>
			blocksOn(day, [span]).map(({ top, bottom }) => ({
				box: node.querySelector('[data-ghosts]'),
				height: (bottom - top) * PX - 1,
				style: { top: `${top * PX}px` }
			}))
		);
	const above = (span: Span, among: readonly Column[], columns: readonly Column[]) =>
		barsIn(
			among.map(({ day }) => day),
			[span]
		).map(({ first, last }) => {
			const share = 100 / columns.length;
			const from = columns.findIndex(({ key }) => key === among[first]?.key);
			return {
				box: region.querySelector('[data-bars]'),
				height: 24,
				style: {
					top: source?.style.top ?? '',
					left: `${from * share}%`,
					width: `calc(${(last - first + 1) * share}% - 9px)`
				}
			};
		});
	return {
		draw: ({ time, column }: Going, columns: readonly Column[]) => {
			const span = { id: '', ...time };
			const among = columns.filter(({ key, name }) => name === undefined || key === column);
			const next = isAbove ? above(span, among, columns) : inHours(span, among);
			next.forEach(({ box, height, style }, index) => {
				const ghost = (drawn[index] ??= ghostOf(source));
				if (box && ghost.parentElement !== box) box.append(ghost);
				const isShort = height < SHORT;
				Object.assign(ghost.style, style, {
					height: `${height}px`,
					flexDirection: isShort ? 'row' : 'column',
					alignItems: isShort ? 'center' : 'stretch',
					gap: isShort ? '4px' : '0'
				});
				if (!isAbove && ghost.lastElementChild) ghost.lastElementChild.textContent = spanText(time);
			});
			for (const ghost of drawn.splice(next.length)) ghost.remove();
			source?.setAttribute('data-moving', '');
			return drawn[0];
		},
		remove: () => {
			for (const ghost of drawn.splice(0)) ghost.remove();
			source?.removeAttribute('data-moving');
		}
	};
};

export type Ghosts = ReturnType<typeof ghostsOf>;

export const removeAfterDraw = (ghosts: Ghosts) => {
	requestAnimationFrame(() => requestAnimationFrame(ghosts.remove));
};
