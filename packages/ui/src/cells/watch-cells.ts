import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Mount } from 'effect/ui';
import { ROW_LINK } from '../table/row-links.ts';
import { Act } from './acts.ts';
import { CELL, CHANGE, ON_A_PHONE, type CellSpot } from './cells.ts';
import { loadCells } from './late-cells.ts';
import { keepWhileAsked, startKeeping } from './typed-ahead.ts';

const CELLS = `:scope > [${CELL}]`;

const isElement = (target: unknown): target is HTMLElement => target instanceof HTMLElement;

export const cellOf = (target: EventTarget | null) =>
	isElement(target) ? target.closest<HTMLElement>(`[${CELL}]`) : null;

const targetIn = (cell: HTMLElement) => cell.querySelector<HTMLElement>(`[${ROW_LINK}]`) ?? cell;

export const spotOf = ({ dataset: { cell = '', row = '' } }: HTMLElement): CellSpot => ({
	id: row,
	field: cell
});

const besideOf = (cell: HTMLElement, key: string) => {
	const row = cell.parentElement;
	const cells = [...(row?.querySelectorAll<HTMLElement>(CELLS) ?? [])];
	const column = cells.indexOf(cell);
	const inRow = (other: Element | null | undefined) =>
		other?.querySelectorAll<HTMLElement>(CELLS)[column];
	return {
		ArrowLeft: () => cells[column - 1],
		ArrowRight: () => cells[column + 1],
		ArrowUp: () => inRow(row?.previousElementSibling),
		ArrowDown: () => inRow(row?.nextElementSibling)
	}[key];
};

export const WatchCells = Mount.makeStream('WatchCells', {}, (marker: HTMLElement) =>
	Stream.callback<Act>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const frame = marker.parentElement ?? marker;
				const listening = new AbortController();
				const { signal } = listening;
				const tell = (act: Act) => Queue.offerUnsafe(queue, act);
				const comeNear = ({ target }: Event) => {
					if (cellOf(target)?.querySelector(`[${CHANGE}]`)) loadCells().catch(() => undefined);
				};
				keepWhileAsked(signal);
				frame.addEventListener('pointerover', comeNear, { signal });
				frame.addEventListener('focusin', comeNear, { signal });
				frame.addEventListener(
					'focusin',
					({ target }) => {
						const cell = cellOf(target);
						if (cell && targetIn(cell) === target) tell(Act.Reached({ spot: spotOf(cell) }));
					},
					{ signal }
				);
				frame.addEventListener(
					'keydown',
					(event) => {
						const { target, key, ctrlKey, metaKey, altKey, shiftKey } = event;
						const cell = cellOf(target);
						if (!cell || ctrlKey || metaKey || altKey || shiftKey || targetIn(cell) !== target)
							return;
						const next = besideOf(cell, key)?.();
						if (next) {
							event.preventDefault();
							return targetIn(next).focus();
						}
						const opens = key === 'F2' || (key === 'Enter' && target === cell);
						if (!opens || event.repeat || !cell.querySelector(`[${CHANGE}]`)) return;
						event.preventDefault();
						startKeeping();
						tell(Act.Opened({ spot: spotOf(cell), phone: false }));
					},
					{ signal }
				);
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	)
);

export const Tell = Mount.make('Tell', {}, () =>
	Effect.sync(() => ({ phone: matchMedia(ON_A_PHONE).matches }))
);
