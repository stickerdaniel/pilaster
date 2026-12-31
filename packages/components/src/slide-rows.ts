import * as Effect from 'effect/Effect';
import { Component, Mount } from 'effect/ui';
import { dressIn } from './dress.ts';
import { letNextPressThrough } from './let-next-press-through.ts';

const LIST = '[data-sortable-list]';
const ROW = '[data-sortable-item]';
const OFFSET = '--sortable-drag-y';
const RAISED = 'data-raised';
const DURATION = 250;
const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

const LOOKS = `@layer components {
	[data-slot='sortable-list'] {
		overflow-anchor: none;
		&:is(tbody)::before {
			position: absolute;
			inset: 0;
			z-index: -1;
			content: '';
		}
	}
	[data-slot='sortable-list-item'] {
		translate: 0 var(${OFFSET});
		&[${RAISED}] {
			position: relative;
			z-index: 1;
			border-radius: calc(var(--radius) - 2px);
			&:not(tr)::before,
			&:is(tr) > :first-child::before {
				position: absolute;
				inset: 0;
				border-radius: inherit;
				box-shadow:
					0 0 0 1px color-mix(in oklab, var(--foreground) 10%, transparent),
					0 10px 15px -3px #0000001a,
					0 4px 6px -4px #0000001a;
				content: '';
				opacity: 0;
				pointer-events: none;
				@media (prefers-reduced-motion: no-preference) {
					transition: opacity ${DURATION}ms;
				}
			}
			&:is(.dark *):not(tr)::before,
			&:is(.dark tr) > :first-child::before {
				background: color-mix(in oklab, var(--foreground) 5%, transparent);
				box-shadow: 0 0 0 1px color-mix(in oklab, var(--foreground) 20%, transparent);
			}
		}
		&[data-moving] {
			z-index: 2;
			&:not(tr)::before,
			&:is(tr) > :first-child::before {
				opacity: 1;
				@starting-style {
					opacity: 0;
				}
			}
		}
		&[data-dragging] {
			cursor: grabbing;
			will-change: translate;
		}
	}
	[data-slot='sortable-list-handle'] {
		cursor: grab;
		&[data-moving] {
			cursor: grabbing;
		}
	}
	[data-slot='sortable-list-steps'] > button {
		@media (pointer: coarse) {
			min-width: 44px;
			min-height: 44px;
		}
	}
}`;

interface Row {
	readonly element: HTMLElement;
	readonly top: number;
	readonly bottom: number;
}

interface Way {
	readonly element: HTMLElement;
	readonly from: number;
	readonly to: number;
}

const offsetOf = (row: HTMLElement) => row.style.getPropertyValue(OFFSET);

const topsOf = (rows: readonly Row[]) =>
	new Map<Node, number>(rows.map(({ element, top }) => [element, top]));

const shiftsOf = (rows: readonly Row[]) => {
	const from = rows.findIndex(({ element }) => element.hasAttribute('data-moving'));
	const to = rows.findIndex(({ element }) => element.hasAttribute('data-drop-position'));
	const [lifted, landing] = [rows[from], rows[to]];
	if (!lifted || !landing) return () => 0;
	const [next, previous] = [rows[from + 1] ?? lifted, rows[from - 1] ?? lifted];
	const isDown = to > from;
	const aside = isDown ? lifted.top - next.top : lifted.bottom - previous.bottom;
	const [first, last] = isDown ? [from, to] : [to, from];
	return (index: number) => {
		if (index === from) return isDown ? landing.bottom - lifted.bottom : landing.top - lifted.top;
		return index >= first && index <= last ? aside : 0;
	};
};

const keepScroll = (list: HTMLElement, act: () => void) => {
	const around: Element[] = [];
	for (let at: Element | null = list; at; at = at.parentElement) around.push(at);
	const scrolled = around.map((at) => ({ at, left: at.scrollLeft, top: at.scrollTop }));
	act();
	for (const { at, left, top } of scrolled) at.scrollTo({ left, top, behavior: 'instant' });
};

const stayAtMoves = (list: HTMLElement) => {
	if (!('moveBefore' in list)) return;
	const move = list.moveBefore.bind(list);
	list.moveBefore = (row: Node, before: Node | null) => {
		if (row.contains(document.activeElement)) keepScroll(list, () => move(row, before));
		else move(row, before);
	};
};

const slideRows = (list: HTMLElement) => {
	const glides = new WeakMap<Node, { readonly animation: Animation; readonly to: number }>();
	let tops = new Map<Node, number>();
	let lifted: HTMLElement | undefined;
	let held: { readonly element: HTMLElement; readonly top: number; offset: number } | undefined;

	const read = (): readonly Row[] =>
		[...list.querySelectorAll<HTMLElement>(ROW)]
			.filter((row) => row.parentElement?.closest(LIST) === list)
			.map((element) => {
				const { offsetTop: top, offsetHeight } = element;
				return { element, top, bottom: top + offsetHeight };
			});

	const shiftNow = (row: HTMLElement) =>
		glides.has(row) ? new DOMMatrixReadOnly(getComputedStyle(row).transform).m42 : 0;

	const glide = ({ element, from, to }: Way, duration: number) => {
		const before = glides.get(element);
		const animation = element.animate(
			{ transform: [from, to].map((y) => `translateY(${y}px)`) },
			{ duration, easing: EASING, fill: to === 0 ? 'none' : 'forwards' }
		);
		before?.animation.cancel();
		glides.set(element, { animation, to });
		animation.onfinish = () => {
			if (!element.hasAttribute('data-moving')) element.removeAttribute(RAISED);
			if (to === 0) glides.delete(element);
		};
	};

	const wayOfHeld = ({ element, top }: Row, { top: start, offset }: NonNullable<typeof held>) => {
		const isReleased = offsetOf(element) === '';
		const from = start - top + (isReleased ? offset : 0);
		const isDropped = isReleased && !element.hasAttribute('data-dragging');
		if (isDropped) held = undefined;
		return { element, from, to: isDropped ? 0 : from };
	};

	const draw = () => {
		const rows = read();
		const shiftOf = shiftsOf(rows);
		const isFirst = tops.size === 0;
		const added: HTMLElement[] = [];
		const ways = rows.flatMap((row, index): Way[] => {
			const { element, top } = row;
			const at = glides.get(element)?.to ?? 0;
			const isPutDown = element === lifted && !element.hasAttribute('data-moving');
			if (element === held?.element) {
				const way = wayOfHeld(row, held);
				return !isPutDown && way.from === at && way.to === at ? [] : [way];
			}
			const to = shiftOf(index);
			const before = tops.get(element);
			if (before === undefined) added.push(element);
			if (!isPutDown && to === at && (before ?? top) === top) return [];
			return [{ element, from: (before ?? top) - top + shiftNow(element), to }];
		});
		const moving = rows.find(({ element }) => element.hasAttribute('data-moving'))?.element;
		const furthest = ways.toSorted((a, b) => Math.abs(b.from - b.to) - Math.abs(a.from - a.to))[0];
		const putDown = ways.find(({ element }) => element === lifted) ?? furthest;
		const raised = moving ?? putDown?.element;
		const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : DURATION;
		if (raised) for (const { element } of rows) element.toggleAttribute(RAISED, element === raised);
		for (const way of ways) glide(way, duration);
		for (const row of added) {
			resized.observe(row);
			if (!isFirst) row.animate({ opacity: [0, 1] }, { duration, easing: EASING });
		}
		if (!held?.element.isConnected) held = undefined;
		lifted = moving ?? held?.element;
		tops = topsOf(rows);
	};

	const follow = (row: HTMLElement) => {
		const offset = offsetOf(row);
		if (offset === '') return held?.element === row;
		const isHeld = held?.element === row;
		if (!isHeld) held = { element: row, top: (tops.get(row) ?? 0) + shiftNow(row), offset: 0 };
		if (held) held.offset = parseFloat(offset);
		return !isHeld;
	};

	const resized = new ResizeObserver(() => {
		tops = topsOf(read());
		draw();
	});
	const changed = new MutationObserver((records) => {
		const ours = records.filter(({ target }) => target === list || tops.has(target));
		const dragged = ours.filter(({ attributeName }) => attributeName === 'style');
		const isFollowed = [...new Set(dragged.map(({ target }) => target))].map(
			(row) => row instanceof HTMLElement && follow(row)
		);
		if (ours.length > dragged.length || isFollowed.includes(true)) draw();
	});
	changed.observe(list, {
		childList: true,
		subtree: true,
		attributeFilter: ['style', 'data-moving', 'data-dragging', 'data-drop-position']
	});
	stayAtMoves(list);
	const pressing = new AbortController();
	letNextPressThrough(list, pressing.signal);
	draw();
	return () => {
		pressing.abort();
		Reflect.deleteProperty(list, 'moveBefore');
		changed.disconnect();
		resized.disconnect();
	};
};

const ownToEachRow = ['--sortable-drag-x', OFFSET].map((name) =>
	Effect.ignore(Effect.try(() => CSS.registerProperty({ name, syntax: '*', inherits: false })))
);

const dress = dressIn(LOOKS);

export const SlideRows = Mount.make('SlideRows', {}, (list: HTMLElement) =>
	Effect.all([...ownToEachRow, Effect.sync(() => dress(list.ownerDocument))], {
		discard: true
	}).pipe(
		Effect.andThen(
			Effect.acquireRelease(
				Effect.sync(() => slideRows(list)),
				(release) => Effect.sync(release)
			)
		),
		Effect.as(Component.noop)
	)
);
