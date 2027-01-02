import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Mount, Router, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn } from '#repo/components/internal';
import { FocusInPlace } from '../focus-in-form.ts';
import { plainRow, valuesOf, type Kit } from '../pages/kit.ts';
import type { AnyRoutes } from '../pages/routes.ts';
import { applySaved, type SavedChange } from '../pages/saved.ts';
import type { Long } from '../table/late-long.ts';
import { RowLink, rowLink, type Position } from '../table/paged-table.ts';
import { ROW_ACTIONS } from '../table/row-links.ts';
import { Act, NO_EDITS, type Edits, type Listing } from './acts.ts';
import {
	CELL,
	CellBox,
	cellAt,
	CellsMessage,
	isLost,
	isRefused,
	isUnsaved,
	keyOf,
	NO_CELLS,
	type Cells,
	type CellsAsked,
	type CellSpot
} from './cells.ts';
import { closedCell, typedOver } from './closed-cell.ts';
import { cellsFoot } from './foot.ts';
import { standing, withMissing, type Row } from './held-rows.ts';
import { CellHints } from './hints.ts';
import { HoldCell } from './hold-cell.ts';
import { lateCells, loadCells } from './late-cells.ts';
import { spotAfter, spotAtEdge, type Grid } from './moves.ts';
import { ForgetKeys, KeepKeys } from './typed-ahead.ts';
import { Tell, WatchCells } from './watch-cells.ts';

const NOWHERE: CellSpot = { id: '', field: '' };

export interface Listed extends Listing {
	readonly person: string;
	readonly list: string;
	readonly rows: readonly Row[] | undefined;
	readonly fields: readonly string[];
	readonly near: ReadonlySet<string>;
	readonly narrows: (field: string) => boolean;
	readonly saved: readonly SavedChange[];
	readonly isSettled: boolean;
	readonly long?: Long | undefined;
	readonly first: number;
	readonly total: number | undefined;
	readonly previous: Position | undefined;
	readonly next: Position | undefined;
}

interface Next {
	readonly edits: Edits;
	readonly loads?: string | undefined;
	readonly strands?: boolean;
	readonly focus?: FocusedRef | undefined;
	readonly page?: Position;
	readonly goes?: Listed['route'];
	readonly form?: string | undefined;
	readonly sends?: CellsAsked;
}

type FocusedRef = Parameters<typeof FocusInPlace.make>[0]['ref'];
type Td<Msg> = ReturnType<Html.H<Msg>['td']['key']>;

export const editorsOf = (kit: Kit) => {
	const { resource, noun } = kit;
	const { resourceName, editInList } = resource;
	let drawn:
		| {
				readonly CellEditor: ReturnType<NonNullable<ReturnType<typeof lateCells>>['cellEditorOf']>;
				readonly CellDrawer: ReturnType<NonNullable<ReturnType<typeof lateCells>>['cellDrawerOf']>;
		  }
		| undefined;
	const editors = () => {
		const late = lateCells();
		if (late) drawn ??= { CellEditor: late.cellEditorOf(kit), CellDrawer: late.cellDrawerOf(kit) };
		return drawn;
	};

	const inputs = () => (kit.update ? kit.inputs(kit.update) : {});
	const waits = (field: string) => inputs()[field]?.waits === true;
	let hasFields = false;
	const loadFields = async () => {
		await Promise.all(editInList.filter(waits).map((field) => inputs()[field]?.preload?.()));
		hasFields = true;
	};
	const isReady = (field: string) => lateCells() !== undefined && (hasFields || !waits(field));
	const LoadEditor = Command.make('LoadEditor', { args: { field: Schema.String } }, ({ field }) =>
		Effect.promise(() =>
			Promise.all([loadCells(), waits(field) && loadFields()]).then(
				() => true,
				() => false
			)
		)
	);

	const placed = ({ long, ...listed }: Listed): Listed => ({
		...listed,
		...(long && {
			long,
			at: JSON.stringify([listed.path, listed.list, long.under]),
			first: long.at + 1
		})
	});

	const isChanged = (field: string) => editInList.includes(field);

	const lockOf = (person: string, row: Row, field: string) => {
		const offer = kit.updateOffer(row.available);
		if (!offer) return `You cannot change this ${noun.one}.`;
		if (offer.reason !== undefined) return offer.reason;
		return kit.accessOf(field, person, valuesOf(row.record), row) === 'open'
			? null
			: `You cannot change "${kit.field(field).title}" of this ${noun.one}.`;
	};

	const ownIn = ({ all }: Cells) => all.filter((cell) => cell.resource === resourceName);

	const shownIn = (edits: Edits, listed: Listed, cells: Cells) => {
		const { rows = [], at, saved, first } = listed;
		const isLong = !!listed.long;
		const above = isLong ? first - 1 : 0;
		const missing = ownIn(cells)
			.filter((cell) => isUnsaved(cell) && cell.place.at === at)
			.map(({ row, id, place }) => ({ row: { ...row, id }, index: place.index - above }))
			.filter(({ index }) => !isLong || (index >= 0 && index <= rows.length));
		const held = edits.held?.at === at ? edits.held : null;
		const stands = held
			? standing(held, {
					...listed,
					isLong,
					rows,
					open: edits.open?.id,
					now: (row) => applySaved(resource, row, saved.slice(held.seen))
				})
			: { rows, moved: 0, unfit: new Set<string>() };
		return { ...stands, held, rows: listed.rows ? withMissing(stands.rows, missing) : [] };
	};

	const gridOf = (rows: readonly Row[], { person, fields }: Listed, phone: boolean): Grid<Row> => ({
		rows,
		fields: fields.filter(isChanged),
		stopsAt: (row, field) => phone || lockOf(person, row, field) === null
	});

	const isAtEnd = (
		rows: readonly Row[],
		{ first, total = 0, long }: Listed,
		{ id }: CellSpot,
		last: boolean
	) =>
		!!long &&
		rows.at(last ? 0 : -1)?.id === id &&
		(last ? first > 1 : first - 1 + rows.length < total);

	const focusOn = ({ id, field }: CellSpot, { fields }: Listed): FocusedRef =>
		fields[0] === field ? RowLink.at(rowLink(kit.noun, { id })) : CellBox.at(keyOf({ id, field }));

	const nextAfter = (edits: Edits, act: Act, listed: Listed, cells: Cells): Next => {
		const { rows, held } = shownIn(edits, listed, cells);
		const { at } = listed;
		const now = { at, seen: listed.saved.length, rows, edited: held?.edited ?? [] };
		const holding = listed.long ? now : (held ?? now);
		const loads = ({ field }: CellSpot) => (isReady(field) ? undefined : field);
		const openAt = (spot: CellSpot, phone: boolean): Next => ({
			edits: {
				...edits,
				open: { ...spot, phone },
				at: spot,
				held: holding,
				arriving: null,
				lost: false
			},
			loads: loads(spot)
		});
		const stay = (next: Edits): Next => ({ edits: next });

		return Act.match(act, {
			Reached: ({ spot }) => stay({ ...edits, at: spot }),
			Opened: ({ spot, phone }) => openAt(spot, phone),
			Started: ({ field }) => {
				const spot = spotAtEdge(gridOf(rows, listed, false), field, false);
				return spot ? openAt(spot, true) : stay(edits);
			},
			Loaded: ({ arrived }) =>
				arrived
					? stay({ ...edits, ready: true })
					: { edits: { ...edits, open: null, lost: edits.open !== null }, strands: true },
			Closed: ({ to }) => {
				const { open } = edits;
				if (!open) return stay(edits);
				const { id, field, phone } = open;
				const closed: Edits = {
					...edits,
					open: null,
					held: { ...holding, edited: [...holding.edited, { id, field }] }
				};
				const focus = to === 'away' && !phone ? undefined : focusOn(open, listed);
				if (to === 'stay' || to === 'away') return { edits: closed, focus, strands: true };
				const grid = gridOf(rows, listed, phone);
				const next = spotAfter(grid, open, to);
				if (next)
					return { edits: { ...closed, open: { ...next, phone }, at: next }, loads: loads(next) };
				const last = to === 'above' || to === 'before';
				const page = last ? listed.previous : listed.next;
				const from = isAtEnd(rows, listed, open, last) ? { spot: { id, field }, to } : undefined;
				if (!page && !from) return { edits: closed, focus, strands: true };
				const [first = field] = last ? grid.fields.toReversed() : grid.fields;
				const isAlong = to === 'next' || to === 'before';
				const arriving = { left: at, field: isAlong ? first : field, phone, last };
				return from
					? { edits: { ...closed, arriving: { ...arriving, from } } }
					: { edits: { ...closed, arriving }, ...(page && { page }) };
			},
			OpenedForm: () => ({ edits: { ...edits, open: null }, form: edits.at?.id }),
			Dropped: ({ turn }) => ({ edits, sends: CellsMessage.Dropped({ turn }) }),
			Resent: ({ cell }) => ({
				edits,
				sends: CellsMessage.Typed({ cell: { ...cell, told: null } })
			}),
			SoughtNext: () => {
				const lost = cells.all.filter(isLost);
				const from = lost.findIndex((cell) => edits.at && keyOf(cell) === keyOf(edits.at));
				const cell = lost[(from + 1) % lost.length];
				if (!cell) return stay(edits);
				const sends = CellsMessage.Wanted({ cell });
				return cell.place.at === at ? { edits, sends } : { edits, sends, goes: cell.place.route };
			},
			Found: ({ cell, phone }) => ({
				...openAt({ id: cell.id, field: cell.field }, phone),
				sends: CellsMessage.Wanted({ cell: null })
			}),
			Arrived: () => {
				const { arriving } = edits;
				if (!arriving) return stay(edits);
				const { field, phone, last, from } = arriving;
				const grid = gridOf(rows, listed, false);
				const spot = from ? spotAfter(grid, from.spot, from.to) : spotAtEdge(grid, field, last);
				if (spot) return openAt(spot, phone);
				return {
					edits: { ...edits, arriving: null },
					focus: from && focusOn(from.spot, listed),
					strands: true
				};
			},
			Updated: () => stay({ ...edits, held: null })
		});
	};

	const update = <Msg>(
		edits: Edits | null,
		act: Act,
		listed: Listed,
		{
			cells = NO_CELLS,
			routes,
			on
		}: {
			readonly cells: Cells | undefined;
			readonly routes: AnyRoutes;
			readonly on: (act: Act) => Msg;
		}
	) => {
		const { loads, strands, focus, goes, ...next } = nextAfter(
			edits ?? NO_EDITS,
			act,
			placed(listed),
			cells
		);
		return {
			...next,
			commands: [
				...(loads
					? [
							LoadEditor.make({ field: loads }).pipe(
								Command.map((arrived) => on(Act.Loaded({ arrived })))
							)
						]
					: []),
				...(strands ? [ForgetKeys.make({}).pipe(Command.asNoop)] : []),
				...(focus ? [FocusInPlace.make({ ref: focus }).pipe(Command.asNoop)] : []),
				...(goes ? [Router.push(routes, goes).pipe(Command.asNoop)] : [])
			]
		};
	};

	const view = <Msg>(
		h: Html.H<Msg>,
		kept: Edits | null,
		asked: Listed,
		cells: Cells = NO_CELLS,
		on: (act: Act) => Msg
	) => {
		const listed = placed(asked);
		const edits = kept ?? NO_EDITS;
		const { person, list, fields, at, route, path, first, total } = listed;
		const isLong = !!listed.long;
		const { rows, moved, unfit, held } = shownIn(edits, listed, cells);
		const own = ownIn(cells);
		const { open } = edits;
		const overlaid = rows.map((row) =>
			own.filter(({ id }) => id === row.id).reduce((row, cell) => typedOver(kit, row, cell), row)
		);
		const places = new Map(rows.map((row, index) => [row.id, { row, index }]));
		const openRow = open && places.get(open.id);
		const lost = own.filter(isRefused);
		const told =
			open && (open.phone || cellAt(lost, open))
				? undefined
				: (lost.findLast(({ told }) => told?.theirs) ??
					(open ? undefined : (cellAt(lost, edits.at ?? NOWHERE) ?? lost.at(-1))));
		const reached = edits.at && places.has(edits.at.id) ? edits.at : null;
		const stop: CellSpot =
			reached && reached.field !== fields[0] && fields.includes(reached.field)
				? reached
				: {
						id: reached?.id ?? rows[0]?.id ?? '',
						field: fields.slice(1).find(isChanged) ?? ''
					};
		const boxOf = ({ id, field }: CellSpot) =>
			['cell', list, id, field].map(encodeURIComponent).join('-');

		const propsOf = (spot: CellSpot, row: Row, index: number, phone: boolean) => {
			const { id, field } = spot;
			const other = fields.find(
				(each) => each !== resource.title && each !== field && each in resource.schema.fields
			);
			const beside =
				other === undefined || kit.isHidden(other, person, valuesOf(row.record), row.withheld)
					? ''
					: kit.field(other).text({
							value: valuesOf(row.record)[other] as never,
							label: row.labels[other as never]
						});
			const number = (first + index).toLocaleString('en');
			const place = total === undefined ? number : `${number} of ${total.toLocaleString('en')}`;
			return {
				person,
				row: plainRow(row),
				field,
				cell: cellAt(own, { id, field }) ?? null,
				place: { route, path, at, index: isLong ? first - 1 + index : index },
				box: phone ? `${boxOf(spot)}-drawer` : boxOf(spot),
				drawer: phone
					? {
							about: [beside, place].filter((text) => text !== '').join(', '),
							locked: lockOf(person, row, field)
						}
					: null
			};
		};

		const closes = {
			Closed: ({ to }: { readonly to: Extract<Act, { readonly _tag: 'Closed' }>['to'] }) =>
				on(Act.Closed({ to })),
			OpenedForm: () => on(Act.OpenedForm())
		};

		const cell = (
			td: Td<Msg>,
			shown: { readonly id: string; readonly field: string; readonly content: View.Content<Msg> }
		) => {
			const { id, field, content } = shown;
			const spot = { id, field };
			const found = places.get(id);
			const placed = td
				.ref(CellBox.at(keyOf(spot)))
				.attrs({ [CELL]: field, 'data-row': id })
				.attr(
					'tabindex',
					fields[0] === field ? undefined : keyOf(stop) === keyOf(spot) ? '0' : '-1'
				);
			if (!found || !isChanged(field))
				return placed.attr('aria-readonly', 'true').children(content);
			const { row, index } = found;
			const own = cellAt(cells.all, spot);
			const lock = lockOf(person, row, field);
			const isOpen = open !== null && keyOf(open) === keyOf(spot);
			const late = isOpen && !open.phone && isReady(field) ? editors() : undefined;
			const box = boxOf(spot);
			if (late)
				return placed.attr(ROW_ACTIONS, '').children(
					late.CellEditor(h, {
						key: box,
						props: { ...propsOf(spot, row, index, false), leaves: open?.leaves === true },
						onEmit: closes
					})
				);
			const isTelling = told !== undefined && own?.turn === told.turn;
			const { title } = kit.field(field);
			const reason = own && isRefused(own) && !isTelling ? own.told?.reason : undefined;
			const hint =
				reason === undefined || reason === ''
					? lock === null && {
							'data-hint': `Change "${title}"`,
							'data-press': fields[0] === field ? 'F2' : 'Enter'
						}
					: { 'data-hint': `Not saved. ${reason}` };
			return placed
				.class('group/cell')
				.attrs(
					lock === null
						? { ...hint, [ROW_ACTIONS]: isTelling ? '' : undefined }
						: { 'aria-readonly': 'true', 'aria-description': lock, 'data-hint': lock }
				)
				.attr('aria-invalid', own && isRefused(own) ? 'true' : undefined)
				.children(
					closedCell(h, {
						kit,
						stored: row,
						name: kit.titleOf(row, person),
						field,
						cell: own,
						lock,
						box,
						isUnder: isOpen,
						tells: isTelling
							? own?.told?.theirs && index <= (openRow?.index ?? index)
								? 'top'
								: 'bottom'
							: null,
						content,
						on: {
							opens: on(Act.Opened({ spot, phone: false })),
							theirs: ({ turn }) => on(Act.Dropped({ turn })),
							mine: (cell) => on(Act.Resent({ cell })),
							form: on(Act.OpenedForm())
						}
					})
				);
		};

		const starts = (field: string) =>
			spotAtEdge(gridOf(rows, listed, false), field, false) && on(Act.Started({ field }));

		const wanted =
			cells.wanted?.place.at === at && cells.wanted.resource === resourceName
				? cells.wanted
				: undefined;
		const isHere = wanted && (!isLong || places.has(wanted.id));
		const isOver =
			held !== null &&
			open === null &&
			edits.arriving === null &&
			listed.isSettled &&
			moved === 0 &&
			unfit.size === 0 &&
			!own.some(isUnsaved);
		const { arriving } = edits;
		const hasArrived =
			arriving &&
			(arriving.left !== at ||
				(arriving.from && !isAtEnd(rows, listed, arriving.from.spot, arriving.last)));
		const due =
			listed.rows &&
			((isHere && {
				key: `found ${wanted.turn}`,
				act: ({ phone }: { readonly phone: boolean }) => Act.Found({ cell: wanted, phone })
			}) ||
				(hasArrived && {
					key: `arrived ${at} ${first} ${rows.length}`,
					act: () => Act.Arrived()
				}) ||
				(isOver && { key: 'over', act: () => Act.Updated() }));
		const Drawer = editors()?.CellDrawer;
		const isAwaited = open ? !open.phone && !isReady(open.field) : arriving?.phone === false;

		const sought =
			wanted && !isHere
				? { index: wanted.place.index, turn: `found ${wanted.turn}`, isOpen: false }
				: openRow
					? { index: first - 1 + openRow.index, turn: `open ${open?.id}`, isOpen: true }
					: undefined;

		return {
			rows: overlaid,
			sought,
			holds: held !== null,
			cell,
			starts,
			rowClass: (id: string) =>
				cn(unfit.has(id) && 'text-muted-foreground', open?.id === id && 'bg-muted/50'),
			inFrame: [
				h.div.key('said').class('sr-only').attr('role', 'status').children(cells.said),
				h.div
					.key('watch')
					.class('contents')
					.onMount(WatchCells().pipe(Mount.map(on))),
				h.div
					.key('hold')
					.class('contents')
					.onMount(HoldCell().pipe(Mount.map(on))),
				CellHints(h, {
					key: 'hints',
					props: { told: told ? { id: told.id, field: told.field } : null }
				}),
				isAwaited &&
					h
						.el('template')
						.key('awaited')
						.onMount(KeepKeys().pipe(Mount.map(() => on(Act.Loaded({ arrived: false }))))),
				due &&
					h
						.el('template')
						.key(due.key)
						.onMount(Tell().pipe(Mount.map((told) => on(due.act(told))))),
				Drawer &&
					Drawer(h, {
						key: 'drawer',
						props: {
							at: open?.phone && openRow ? propsOf(open, openRow.row, openRow.index, true) : null
						},
						onEmit: closes
					})
			],
			foot: cellsFoot(h, {
				noun,
				moved,
				unfit: unfit.size,
				unsaved: cells.all.filter(isLost).length,
				lost: edits.lost,
				on: { again: on(Act.Updated()), next: on(Act.SoughtNext()) }
			})
		};
	};

	return { update, view };
};
