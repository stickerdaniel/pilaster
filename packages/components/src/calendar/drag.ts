import { daysAfter, wallAt } from './days.ts';
import {
	columnsIn,
	daysTo,
	ENTRY,
	ghostsOf,
	isBar,
	isSame,
	liftedAs,
	mayTake,
	movedAs,
	PX,
	removeAfterDraw,
	timeOf,
	type Column,
	type Dragged,
	type Ghosts,
	type Going
} from './ghosts.ts';
import { blocksOn } from './layout.ts';
import { dragged, endedAt, freeAt, freeBetween, HALF, movedByDays, stepped } from './moves.ts';

const [MOVED, STEADY, HOLD] = [4, 10, 500];
const [EDGE, FASTEST] = [48, 14];
const [LAST, REACH] = [1439, 20];

interface Point {
	readonly x: number;
	readonly y: number;
}

interface Drag {
	readonly source: HTMLElement | undefined;
	readonly to: (point: Point, columns: readonly Column[]) => Going;
	readonly drop: (going: Going) => Dragged | undefined;
}

const under = (columns: readonly Column[], x: number) =>
	columns.find(({ right }) => x < right) ?? (columns.at(-1) as Column);

const minuteAt = ({ top }: Column, y: number) => Math.min(LAST + 1, Math.max(0, (y - top) / PX));

const speed = (into: number) => Math.ceil((Math.min(EDGE, into) / EDGE) * FASTEST);

const scrollAt = (region: HTMLElement, { x, y }: Point) => {
	const { left, right, top, bottom } = region.getBoundingClientRect();
	const sizeOf = (slot: string) => region.querySelector<HTMLElement>(`[data-slot=${slot}]`);
	const along = (at: number, first: number, last: number) => {
		if (at < first + EDGE) return -speed(first + EDGE - at);
		return at > last - EDGE ? speed(at - last + EDGE) : 0;
	};
	const { scrollLeft, scrollTop } = region;
	const isWide = region.scrollWidth > region.clientWidth;
	const gutter = sizeOf('calendar-gutter')?.offsetWidth ?? 0;
	region.scrollBy({
		left: isWide ? along(x, left + gutter, right) : 0,
		top: along(y, top + (sizeOf('calendar-head')?.offsetHeight ?? 0), bottom),
		behavior: 'instant'
	});
	return region.scrollLeft !== scrollLeft || region.scrollTop !== scrollTop;
};

const drawing = (start: Column, y: number): Drag => {
	const first = Math.min(LAST, minuteAt(start, y));
	return {
		source: undefined,
		to: (point, now) => {
			const own = now.find(({ key }) => key === start.key) ?? start;
			const last = minuteAt(own, point.y);
			const isClick = Math.abs(last - first) < HALF / 4;
			return {
				time: isClick ? freeAt(start.day, first) : freeBetween(start.day, first, last),
				column: start.key
			};
		},
		drop: ({ time, column }) => ({ _tag: 'Drew', ...time, column })
	};
};

const moving = (source: HTMLElement, start: Column, y: number, isEnd: boolean): Drag => {
	const time = timeOf(source);
	const pressed = minuteAt(start, y);
	const drop = (going: Going) => movedAs(source, { time, column: start.key }, going);
	const ownIn = (now: readonly Column[]) => now.find(({ key }) => key === start.key) ?? start;
	const nextIn = (now: readonly Column[], { x }: Point) => {
		const next = under(now, x);
		return mayTake(source, next) ? next : ownIn(now);
	};
	if (isBar(source))
		return {
			source,
			drop,
			to: (point, now) => {
				const { key, day } = nextIn(now, point);
				return { time: movedByDays(time, daysTo(start.day, day)), column: key };
			}
		};
	if (isEnd) {
		const end = wallAt(time.to);
		return {
			source,
			drop,
			to: (point, now) => {
				const next = start.name === undefined ? under(now, point.x) : ownIn(now);
				const wall = {
					day: daysAfter(end.day, daysTo(start.day, next.day)),
					minute: stepped(end.minute, minuteAt(next, point.y) - pressed)
				};
				return { time: endedAt(time, wall), column: start.key };
			}
		};
	}
	const [piece] = blocksOn(start.day, [{ id: '', ...time }]);
	const { top = 0, bottom = 0, cut } = piece ?? {};
	return {
		source,
		drop,
		to: (point, now) => {
			const { key, day, ...next } = nextIn(now, point);
			const by = minuteAt({ key, day, ...next }, point.y) - pressed;
			return {
				time: dragged(time, { day: start.day, top, bottom, cut }, { day, by }),
				column: key
			};
		}
	};
};

const dragOf = (
	target: Element,
	{ x, y }: Point,
	columns: readonly Column[],
	isTouch: boolean
): Drag | undefined => {
	const source = target.closest<HTMLElement>(ENTRY);
	const start = under(columns, x);
	if (!source) return target.closest('[data-free]') ? drawing(start, y) : undefined;
	if (source.dataset['moves'] === undefined) return undefined;
	const handle = source.querySelector('[data-slot=calendar-end]');
	const { bottom, height } = source.getBoundingClientRect();
	const isEnd = isTouch
		? y > bottom - Math.min(REACH, height / 3)
		: handle?.contains(target) === true;
	return moving(source, start, y, handle !== null && isEnd);
};

export const dragIn = (
	region: HTMLElement,
	signal: AbortSignal,
	offer: (dragged: Dragged) => void
) => {
	const on = <Name extends keyof HTMLElementEventMap>(
		target: Window | HTMLElement,
		name: Name,
		handle: (event: HTMLElementEventMap[Name]) => void,
		options: AddEventListenerOptions = {}
	) => target.addEventListener(name, handle as EventListener, { ...options, signal });

	let pressed: { readonly event: PointerEvent; readonly drag: Drag | undefined } | undefined;
	let lifted: Ghosts | undefined;
	let going: Going | undefined;
	let point: Point = { x: 0, y: 0 };
	let frame = 0;
	let heldAt = 0;
	let wasFree = false;
	let isOver = false;
	const hover = document.createElement('div');
	hover.className = 'pointer-events-none absolute bg-muted/50';
	hover.style.cssText = `inset-inline: -2px -6px; height: ${HALF * PX}px`;

	const draw = () => {
		const columns = columnsIn(region);
		if (!pressed?.drag || !lifted || columns.length === 0) return;
		const next = pressed.drag.to(point, columns);
		if (going && isSame(next, going)) return;
		going = next;
		lifted.draw(next, columns);
	};
	const follow = () => {
		const isScrolling = scrollAt(region, point);
		draw();
		frame = isScrolling ? requestAnimationFrame(follow) : 0;
	};
	const again = () => {
		if (frame === 0) frame = requestAnimationFrame(follow);
	};
	const lift = () => {
		frame = 0;
		hover.remove();
		lifted = ghostsOf(region, pressed?.drag?.source);
		region.setAttribute('data-dragging', '');
		again();
	};
	const hold = () => {
		if (performance.now() < heldAt) frame = requestAnimationFrame(hold);
		else lift();
	};
	const end = () => {
		cancelAnimationFrame(frame);
		frame = 0;
		isOver = lifted !== undefined;
		region.removeAttribute('data-dragging');
		[pressed, lifted, going] = [undefined, undefined, undefined];
	};
	const cancel = () => {
		lifted?.remove();
		end();
	};
	const isPressed = ({ pointerId }: PointerEvent) => pressed?.event.pointerId === pointerId;

	on(region, 'pointerdown', (event) => {
		if (pressed) return;
		[isOver, wasFree] = [false, false];
		const { target, clientX, clientY, pointerType } = event;
		const columns = columnsIn(region);
		if (event.button !== 0 || !event.isPrimary || !(target instanceof Element)) return;
		if (columns.length === 0) return;
		const isTouch = pointerType === 'touch';
		point = { x: clientX, y: clientY };
		wasFree = target.closest('[data-free]') !== null;
		pressed = { event, drag: dragOf(target, point, columns, isTouch) };
		if (pressed.drag?.source) offer(liftedAs(pressed.drag.source));
		if (!isTouch || !pressed.drag) return;
		heldAt = performance.now() + HOLD;
		hold();
	});
	on(window, 'pointermove', (event) => {
		if (!pressed || !isPressed(event)) return;
		const { clientX, clientY, pointerType } = pressed.event;
		const way = Math.hypot(event.clientX - clientX, event.clientY - clientY);
		if (!lifted) {
			if (pointerType === 'touch') return way > STEADY ? end() : undefined;
			if (way < MOVED) return;
			if (!pressed.drag) return end();
			lift();
		}
		point = { x: event.clientX, y: event.clientY };
		again();
	});
	on(window, 'pointerup', (event) => {
		if (!pressed || !isPressed(event)) return;
		point = { x: event.clientX, y: event.clientY };
		draw();
		const ghosts = lifted;
		const dropped = going && pressed.drag?.drop(going);
		end();
		if (!ghosts) return;
		if (!dropped) return ghosts.remove();
		offer(dropped);
		removeAfterDraw(ghosts);
	});
	on(window, 'pointercancel', cancel);
	on(window, 'blur', cancel);
	on(
		window,
		'keydown',
		(event) => {
			if (event.key !== 'Escape' || !lifted) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			cancel();
		},
		{ capture: true }
	);
	on(region, 'touchmove', (event) => lifted && event.preventDefault(), { passive: false });
	on(region, 'contextmenu', (event) => lifted && event.preventDefault());
	on(
		window,
		'click',
		(event) => {
			if (!isOver) return;
			isOver = false;
			event.preventDefault();
			event.stopImmediatePropagation();
		},
		{ capture: true }
	);
	on(region, 'click', ({ target, clientX, clientY }) => {
		if (!wasFree || !(target instanceof Element) || target.closest(ENTRY)) return;
		if (!target.closest('[data-free]')) return;
		const column = under(columnsIn(region), clientX);
		const minute = Math.min(LAST, minuteAt(column, clientY));
		offer({ _tag: 'Drew', ...freeAt(column.day, minute), column: column.key });
	});
	on(region, 'pointermove', ({ target, pointerType, clientY }) => {
		if (pressed || pointerType !== 'mouse' || !(target instanceof Element)) return;
		const column = target.closest(ENTRY) ? null : target.closest<HTMLElement>('[data-free]');
		const box = column?.querySelector('[data-ghosts]');
		if (!column || !box) return hover.remove();
		const minute = (clientY - column.getBoundingClientRect().top) / PX;
		hover.style.top = `${Math.floor(minute / HALF) * HALF * PX}px`;
		if (hover.parentElement !== box) box.append(hover);
	});
	on(region, 'pointerleave', () => hover.remove());
	return () => {
		cancel();
		hover.remove();
	};
};
