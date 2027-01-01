import { expect, test } from 'vitest';
import { fieldTypes } from '#repo/fields';
import { bindFields } from '#repo/fields/internal';
import {
	applySaved,
	calendarEntriesOf,
	calendarMovesOf,
	CellsMessage,
	entryOf,
	isRefused,
	kitOf,
	NO_CELLS,
	openMove,
	saveCells,
	type Cell,
	type Cells
} from '#repo/ui/internal';
import { holds } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { Shifts, YardAdmin } from './testing/yard.ts';

const ORDERS = Number(process.env['ORDERS'] ?? 5000);
const FIRST = Number(process.env['FIRST_ORDER'] ?? 1);

type Kit = ReturnType<typeof kitOf>;
type Setup = Parameters<typeof kitOf>[0];
type Row = Cell['row'];
type Change = Parameters<typeof applySaved>[2][number];
type Values = Readonly<Record<string, unknown>>;
type Field = 'task' | 'bayId' | 'start' | 'end';

const FIELDS = ['task', 'bayId', 'start', 'end'] as const;
const PLACE = { route: { _tag: 'Shifts' }, path: '/shifts/calendar', at: '', index: 0 } as never;

const bound = bindFields(YardAdmin, fieldTypes);
await bound.load(Shifts);
const setup = {
	panel: YardAdmin,
	fieldTypes,
	bound,
	routes: { base: () => '' },
	personOf: personWith,
	holds: (id: string) => holds(personWith(id)),
	cellsOf: () => ({})
} as unknown as Setup;

interface Asked {
	readonly record: Row['record'];
	readonly typed: Values;
	readonly attempt: { readonly commandId: string } | null;
	readonly form: string;
}

const real = kitOf(setup, entryOf(setup, Shifts as never));
const kit = {
	...real,
	queries: {
		...real.queries,
		RunAction: { make: (asked: Asked) => ({ pipe: () => ({ asked }) }) }
	}
} as unknown as Kit;
const calendar = kit.resource.calendar as NonNullable<Kit['resource']['calendar']>;
const moves = calendarMovesOf(kit, calendar, calendarEntriesOf(kit, calendar));

const valuesOf = ({ record }: Pick<Row, 'record'>) => record as unknown as Record<Field, unknown>;

interface Told {
	readonly model: Cells;
	readonly asked: readonly Asked[];
	readonly changes: readonly Change[];
	readonly toasts: readonly string[];
	readonly isMoving: boolean;
}

const stepOf = (told: Told): object => ({
	model: told.model,
	props: { person: '1', path: '/shifts/calendar', undone: 0 },
	told,
	set: (model: Cells) => stepOf({ ...told, model }),
	run: (...commands: ReadonlyArray<{ readonly asked?: Asked }>) =>
		stepOf({ ...told, asked: [...told.asked, ...commands.flatMap(({ asked }) => asked ?? [])] }),
	emit: ({ change, is }: { readonly change?: Change; readonly is?: boolean }) =>
		stepOf({
			...told,
			changes: [...told.changes, ...(change ? [change] : [])],
			isMoving: is ?? told.isMoving
		}),
	send: (_: unknown, toast: object) =>
		stepOf({ ...told, toasts: [...told.toasts, JSON.stringify(toast)] })
});

const stepped = (model: Cells, message: CellsMessage) => {
	const isMoving = openMove(model) !== undefined;
	const step = stepOf({ model, asked: [], changes: [], toasts: [], isMoving });
	const next = saveCells(
		(resource) => (resource === 'Shifts' ? kit : undefined),
		step as never,
		message
	);
	return (next as unknown as { readonly told: Told }).told;
};

const drawer = (seed: number) => {
	let state = seed;
	const next = () => {
		state = (state + 0x6d2b79f5) | 0;
		const mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		const again = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((again ^ (again >>> 14)) >>> 0) / 2 ** 32;
	};
	return <T>(among: readonly T[]) => among[Math.floor(next() * among.length)] as T;
};

interface Author {
	readonly by: 'me' | 'her';
	readonly revision: number;
	readonly command?: string;
}
type Answer = Extract<CellsMessage, { readonly _tag: 'Answered' }>['answer'];

interface Sent extends Asked {
	readonly turn: number;
	readonly command: string;
	readonly seen: Seen;
	isAnswered: boolean;
}
type Seen = Readonly<Record<Field, readonly unknown[]>>;
interface Gesture {
	readonly values: Partial<Record<Field, unknown>>;
	isTold: boolean;
}

const roomOf = (id: unknown) => ({
	id: typeof id === 'string' ? id : '',
	name: `Bay ${id}`,
	note: undefined,
	color: 1
});

const play = (seed: number) => {
	const pick = drawer(seed);
	const story: string[] = [];
	const faults: string[] = [];

	const first = { task: 'Paint', bayId: 'a', start: 100, end: 110 };
	const rest = { id: 's', clientIds: [], state: 'agreed', cover: 'found', archived: false };
	let stored = { ...rest, ...first, revision: 1 };
	const authors: Partial<Record<Field, Author>> = {};
	const repliesWhole = pick([true, false]);
	const answers = new Map<string, Answer>();
	const unanswered = new Set<string>();

	const rowOf = (record: typeof stored) =>
		({
			record,
			labels: { bayId: `Bay ${record.bayId}` },
			available: { Edit: { _tag: 'Open' } }
		}) as unknown as Row;

	let clock = 1;
	let read = { row: rowOf(stored), at: clock };
	let changes: readonly Change[] = [];
	let cells: Cells = NO_CELLS;
	let sent: readonly Sent[] = [];
	const gestures: Gesture[] = [];
	const begun = new Map<number, Seen>();
	let seen: Seen = { task: [], bayId: [], start: [], end: [] };
	let held: { readonly drawn: Row; readonly seen: Seen } | undefined;
	let wentBack = false;
	let last: { readonly turn: number; readonly from: Gesture['values'] } | undefined;
	let [others, losses] = [0, 0];

	const onPage = () =>
		applySaved(
			kit.resource,
			read.row,
			changes.filter(({ at }) => at >= read.at)
		) ?? read.row;
	const drawn = () => moves.withMoves(new Map([['s', onPage()]]), cells).get('s') ?? onPage();
	const look = () => {
		const values = valuesOf(drawn());
		seen = Object.fromEntries(
			FIELDS.map((id) => [id, [...seen[id], values[id]]])
		) as unknown as Seen;
	};
	look();

	const send = (message: CellsMessage) => {
		clock += 1;
		const before = cells.all.filter(isRefused).map(({ turn }) => turn);
		const told = stepped(cells, message);
		cells = told.model;
		if (told.isMoving !== (openMove(cells) !== undefined))
			faults.push(`nobody hears that a move is ${told.isMoving ? 'saved' : 'on its way'}`);
		changes = [...changes, ...told.changes];
		sent = [
			...sent,
			...told.asked.map((asked, index) => {
				const turn = Number(asked.form.split(' ')[1]);
				const command = asked.attempt?.commandId ?? `c${sent.length + index}`;
				return { ...asked, turn, command, seen: begun.get(turn) ?? seen, isAnswered: false };
			})
		];
		const isNew = cells.all.some((cell) => isRefused(cell) && !before.includes(cell.turn));
		const isTold = isNew || told.toasts.some((toast) => toast.includes('was not'));
		if (isTold) for (const gesture of gestures) gesture.isTold = true;
		look();
		return isTold;
	};

	const decide = ({ command, record, typed, seen }: Sent): Answer => {
		const known = answers.get(command);
		if (known) return known;
		const since = Number((record as { readonly revision?: number }).revision);
		const asked = FIELDS.filter((id) => id in typed && stored[id] !== typed[id]);
		const meanwhile = asked.filter((id) => (authors[id]?.revision ?? 0) > since);
		const refused = (rejection: object) =>
			({ _tag: 'Refused', labels: {}, rejection }) as unknown as Answer;
		const decided = () => {
			if (meanwhile.length > 0)
				return refused({
					_tag: 'ChangedMeanwhile',
					record: stored,
					changes: meanwhile.map((field) => ({ field, ...authors[field] }))
				});
			if (asked.includes('bayId') && typed['bayId'] === 'closed')
				return refused({
					_tag: 'ReferenceRefused',
					chosen: [{ field: 'bayId', id: 'closed' }]
				});
			const revision = stored.revision + 1;
			for (const id of asked) {
				if (authors[id]?.by === 'her' && !seen[id].includes(stored[id]))
					faults.push(`${command} overwrites ${id} ${stored[id]}, which nobody saw`);
				authors[id] = { by: 'me', revision, command };
			}
			if (asked.length > 0) stored = { ...stored, ...typed, revision };
			const told = repliesWhole ? stored : { id: 's', revision };
			const record = asked.length > 0 ? told : null;
			return {
				_tag: 'Saved',
				key: 'k',
				at: 0,
				sent: typed,
				reply: { record }
			} as unknown as Answer;
		};
		const answer = decided();
		answers.set(command, answer);
		story.push(`${command} asks ${JSON.stringify(typed)} since ${since}: ${answer._tag}`);
		return answer;
	};

	const isMine = (id: string) => authors[id as Field]?.by !== 'her';
	const isUnsure = (id: string) => unanswered.has(authors[id as Field]?.command ?? '');

	const goesBack = () => {
		wentBack = true;
		last = undefined;
	};
	const arrive = (each: Sent) => {
		each.isAnswered = true;
		const answer = decide(each);
		unanswered.delete(each.command);
		story.push(`the answer to ${each.command} arrives`);
		const waiting = cells.all.filter(({ stands }) => stands === 'waiting');
		if (answer._tag === 'Refused') goesBack();
		const isTold = send(CellsMessage.Answered({ turn: each.turn, answer, at: clock }));
		if (!isTold || answer._tag !== 'Refused') return;
		const { _tag } = answer.rejection as { readonly _tag: string };
		const behind = waiting.flatMap(({ move }) => Object.keys(move?.values ?? {}));
		const fields = [...new Set([...Object.keys(each.typed), ...behind])];
		if (_tag === 'ChangedMeanwhile' && fields.every((id) => isMine(id) && !isUnsure(id)))
			faults.push(`${each.command} is refused for the own change of ${fields.join(', ')}`);
	};
	const open = () => sent.filter(({ isAnswered }) => !isAnswered);
	const undecided = () => open().filter(({ command }) => !answers.has(command));

	const enter = (message: CellsMessage, values: Gesture['values'], since: Seen) => {
		gestures.push({ values, isTold: false });
		begun.set(cells.turns + 1, since);
		send(message);
	};

	const lift = () => {
		held = { drawn: drawn(), seen };
		wentBack = false;
		story.push(`lifts ${JSON.stringify(valuesOf(held.drawn))}`);
		send(CellsMessage.Lifted(moves.liftedFrom(onPage())));
	};
	const drop = () => {
		const lifted = held;
		const from = moves.beginsIn(cells, 's');
		held = undefined;
		if (!lifted || !from) return;
		const { start, end, bayId } = valuesOf(lifted.drawn);
		const [by, kind] = [pick([-1, 1, 2]), pick(['time', 'time', 'end', 'bay', 'both'] as const)];
		const goes = kind === 'bay' || kind === 'both';
		const bay = goes ? pick(['a', 'b', 'c', 'closed'].filter((id) => id !== bayId)) : bayId;
		const time = {
			from: Number(start) + (kind === 'time' || kind === 'both' ? by : 0),
			to: Number(end) + (kind === 'end' ? Math.abs(by) : kind === 'bay' ? 0 : by)
		};
		const rooms = {
			before: roomOf(valuesOf(from.now).bayId),
			after: goes ? roomOf(bay) : undefined
		};
		const cell = moves.cellFor({ ...from, name: 'Paint' }, time, rooms, {
			person: '1',
			place: PLACE
		});
		story.push(`drops ${JSON.stringify(cell?.move?.values)}`);
		if (!cell) return;
		const wanted = { start: time.from, end: time.to, bayId: bay };
		const values = Object.fromEntries(
			Object.entries(wanted).filter(([id, value]) => valuesOf(lifted.drawn)[id as Field] !== value)
		);
		enter(CellsMessage.Typed({ cell }), values, lifted.seen);
		const seenAt = valuesOf(lifted.drawn);
		const places = Object.keys(cell.move?.values ?? {}).map((id) => [id, seenAt[id as Field]]);
		last = wentBack ? undefined : { turn: cells.turns, from: Object.fromEntries(places) };
	};
	const type = () => {
		const row = onPage();
		const task = `Mine ${clock}`;
		story.push(`types ${task}`);
		const cell = {
			resource: 'Shifts',
			id: 's',
			field: 'task',
			name: 'Paint',
			draft: task,
			label: '',
			row,
			place: PLACE,
			told: null
		};
		const inList = [...seen.task, valuesOf(row).task];
		enter(CellsMessage.Typed({ cell }), { task }, { ...seen, task: inList });
	};
	const undo = () => {
		const before = valuesOf(drawn());
		const open = openMove(cells);
		const place = (open ?? cells.back)?.turn === last?.turn ? last?.from : undefined;
		begun.set(cells.turns + 1, seen);
		send(CellsMessage.Undone());
		const now = valuesOf(drawn());
		const ids = FIELDS.filter((id) => id in (cells.all.at(-1)?.move?.values ?? {}));
		const values = Object.fromEntries(
			ids.flatMap((id) => (now[id] === before[id] ? [] : [[id, now[id]]]))
		);
		story.push(`undoes to ${JSON.stringify(values)}`);
		gestures.push({ values, isTold: false });
		for (const [id, value] of Object.entries(place ?? {}))
			if (now[id as Field] !== value)
				faults.push(`Undo brings ${id} to ${now[id as Field]}, and it was ${value}`);
	};
	const changeByHer = () => {
		others += 1;
		const change = pick([
			{ start: 1000 * others, end: 1000 * others + 10 },
			{ start: 80 - others },
			{ bayId: `hers ${others}` },
			{ task: `Hers ${others}` }
		]);
		const revision = stored.revision + 1;
		stored = { ...stored, ...change, revision };
		for (const id of Object.keys(change)) authors[id as Field] = { by: 'her', revision };
		story.push(`somebody else changes ${JSON.stringify(change)}, revision ${revision}`);
	};
	const readAgain = () => {
		clock += 1;
		read = { row: rowOf(stored), at: clock };
		story.push(`the week is read, revision ${stored.revision}`);
		look();
	};
	const lose = () => {
		losses += 1;
		const each = pick(open());
		each.isAnswered = true;
		if (pick([true, false])) decide(each);
		story.push(`no answer to ${each.command}`);
		if (!cells.all.some(({ stands, move }) => stands === 'waiting' && move))
			unanswered.add(each.command);
		const attempt = { commandId: each.command, newId: 'n', key: 'k' } as never;
		const isTold = send(
			CellsMessage.Answered({
				turn: each.turn,
				answer: { _tag: 'Unanswered', attempt } as Answer,
				at: clock
			})
		);
		if (isTold) goesBack();
	};
	const again = () => {
		const cell = moves.refusedIn(cells);
		if (!cell) return;
		story.push('tries again');
		const isThere = moves.isStoredIn(new Map([['s', onPage()]]), cell);
		if (isThere) return void send(CellsMessage.Dropped({ turn: cell.turn }));
		gestures.push({ values: cell.move?.values ?? {}, isTold: false });
		send(CellsMessage.Resent({ turn: cell.turn }));
	};
	const close = () => {
		story.push('closes the note');
		send(CellsMessage.Dropped({ turn: moves.refusedIn(cells)?.turn ?? 0 }));
	};
	const quick = () => {
		lift();
		drop();
	};

	const acts: ReadonlyArray<readonly [isOpen: () => boolean, act: () => void]> = [
		[() => !held, lift],
		[() => held !== undefined, drop],
		[() => !held, quick],
		[() => !held, type],
		[() => !held && (cells.back !== null || openMove(cells) !== undefined), undo],
		[() => others < 2, changeByHer],
		[() => true, readAgain],
		[() => undecided().length > 0, () => void decide(pick(undecided()))],
		[() => open().length > 0, () => arrive(pick(open()))],
		[() => open().length > 0 && losses < 2, lose],
		[() => !held && moves.refusedIn(cells)?.late === true, again],
		[() => moves.refusedIn(cells) !== undefined, close]
	];
	const length = pick([3, 4, 5, 6, 7, 8, 9, 10, 11]);
	for (let turn = 0; turn < length; turn += 1) pick(acts.filter(([isOpen]) => isOpen()))[1]();
	for (let turn = 0; turn < 30; turn += 1) {
		const [next] = open();
		if (next) arrive(next);
	}

	if (cells.all.some(({ stands }) => stands === 'waiting' || stands === 'sending'))
		faults.push('something stays open');
	for (const id of FIELDS) {
		const last = gestures.findLast(({ values }) => id in values);
		if (!last || last.isTold || stored[id] === last.values[id]) continue;
		if (isMine(id) && !isUnsure(id))
			faults.push(`${id} is ${stored[id]} and nobody hears that ${last.values[id]} got lost`);
	}
	return faults.length > 0 ? { seed, faults, story } : undefined;
};

test('no order of moves, typed values, answers and reads loses a change without a word', () => {
	const found = Array.from({ length: ORDERS }, (_, index) => play((FIRST + index) * 7919)).flatMap(
		(each) => each ?? []
	);
	const shortest = found.toSorted((one, other) => one.story.length - other.story.length);
	expect({ orders: found.length, shortest: shortest.slice(0, 3) }).toEqual({
		orders: 0,
		shortest: []
	});
}, 120_000);
