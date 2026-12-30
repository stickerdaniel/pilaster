import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Pulse, RunEnd } from '#repo/core/internal';

export const LEASE = 30;
export const ALIVE = 15;
export const MOST_OWN = 100;
export const MOST_LINKED = 10;

export type Outcome = 'done' | 'refused' | 'notNow' | 'gone' | 'failed';

export interface Settled {
	readonly outcome: Outcome;
	readonly reason: string | null;
}

export interface TakenLine {
	readonly at: number;
	readonly line: number;
	readonly id: string;
	readonly revision: number | null;
	readonly key: string | null;
	readonly met: readonly string[];
	readonly input: string | null;
	readonly cells: string;
	readonly settled: Settled | null;
}

export interface Repeated {
	readonly id: string;
	readonly line: number;
	readonly key: string | null;
}

export interface StrayLine {
	readonly at: number;
	readonly line: number;
	readonly cells: string;
	readonly outcome: Outcome | null;
	readonly reason: string | null;
}

export interface SettledLine extends Settled {
	readonly id: string;
	readonly mark: string;
	readonly met?: readonly string[];
}

export interface PlannedLine {
	readonly id: string;
	readonly input: string | null;
	readonly settled: Settled | null;
}

export interface OpenLine {
	readonly id: string;
	readonly revision: number | null;
	readonly mark: string;
	readonly input: string;
	readonly tries: number;
	readonly cut: boolean;
}

export interface LeftOutLine {
	readonly id: string | null;
	readonly settled: Settled | null;
}

export interface Progress {
	readonly done: number;
	readonly of: number;
}

export const MOST_COUNTED = 2 ** 31 - 1;

export const Result = Schema.Union([
	Schema.Struct({ text: Schema.String }),
	Schema.Struct({
		name: Schema.String,
		type: Schema.String,
		size: Schema.Int,
		file: Schema.String
	})
]);
export type Result = typeof Result.Type;

export interface SpentFile {
	readonly file: string;
	readonly forgotten: boolean;
}

interface Turn {
	readonly ahead: number;
	readonly wait: number;
	readonly taken: number;
}

interface Standing {
	readonly total: number | null;
	readonly settled: number;
	readonly done: number;
	readonly before: number;
	readonly beside: number;
}

type Lane = 'actions' | 'works';

interface Started {
	readonly lane?: Lane;
	readonly person: string;
	readonly resource: string;
	readonly action: string;
	readonly chosen: number | null;
}

export interface OwnRow extends Omit<Started, 'person' | 'chosen' | 'lane'>, Standing {
	readonly id: string;
	readonly began: number;
	readonly count: number | null;
	readonly left: number;
	readonly leftOut: number;
	readonly end: RunEnd | null;
	readonly made: Result | 'text' | null;
	readonly erased: boolean;
	readonly reads: readonly string[];
}

export const standsOf = (
	end: RunEnd | null,
	{ total, settled, before, beside }: Omit<Standing, 'done'>
): Pulse['runs'][number]['stands'] => {
	if (end) return { _tag: 'Ended', ...end };
	return total === null
		? { _tag: 'Waiting', before }
		: { _tag: 'Working', done: settled, total, beside };
};

type Waits = readonly number[];

export interface RunRows {
	readonly enter: (run: string, started: Started) => Effect.Effect<void>;
	readonly turn: (run: string) => Effect.Effect<Turn>;
	readonly hold: (
		run: string,
		taken: number,
		waits: Waits,
		progress: Progress | null
	) => Effect.Effect<{ readonly stale: boolean }>;
	readonly leave: (run: string, taken: number) => Effect.Effect<void>;
	readonly rest: (run: string, seconds: number) => Effect.Effect<void>;
	readonly age: (run: string) => Effect.Effect<number>;
	readonly begin: (run: string, waits: Waits) => Effect.Effect<number>;
	readonly again: (run: string, waits: Waits) => Effect.Effect<void>;
	readonly giveBack: (run: string) => Effect.Effect<void>;
	readonly plan: (run: string, lines: readonly PlannedLine[]) => Effect.Effect<boolean>;
	readonly take: (run: string, lines: readonly TakenLine[]) => Effect.Effect<void>;
	readonly seal: (run: string, reasonOf: (first: Repeated) => string) => Effect.Effect<void>;
	readonly made: (run: string) => Effect.Effect<readonly string[]>;
	readonly stray: (run: string, after: number, take: number) => Effect.Effect<readonly StrayLine[]>;
	readonly open: (run: string, most: number) => Effect.Effect<readonly OpenLine[]>;
	readonly left: (run: string) => Effect.Effect<{ readonly count: number; readonly wait: number }>;
	readonly settle: (run: string, lines: readonly SettledLine[]) => Effect.Effect<void>;
	readonly sending: (run: string, id: string, waits: Waits) => Effect.Effect<void>;
	readonly later: (run: string, ids: readonly string[], waits: Waits) => Effect.Effect<void>;
	readonly unsent: (run: string, ids: readonly string[]) => Effect.Effect<void>;
	readonly reads: (run: string, resource: string) => Effect.Effect<void>;
	readonly readBy: (run: string) => Effect.Effect<readonly string[]>;
	readonly answer: (run: string, step: string) => Effect.Effect<string | null>;
	readonly remember: (
		run: string,
		taken: number,
		step: string,
		answer: string
	) => Effect.Effect<boolean>;
	readonly writes: (run: string, taken: number, file: string) => Effect.Effect<boolean>;
	readonly spend: (run: string, file: string) => Effect.Effect<void>;
	readonly finish: (run: string, taken: number, result: Result) => Effect.Effect<boolean>;
	readonly result: (
		run: string
	) => Effect.Effect<Pick<OwnRow, 'erased' | 'reads'> & { readonly result: Result | null }>;
	readonly spentFiles: (run: string) => Effect.Effect<readonly string[]>;
	readonly erasedFiles: (resource: string) => Effect.Effect<readonly SpentFile[]>;
	readonly fileGone: (run: string, file: string) => Effect.Effect<void>;
	readonly end: (run: string, end: RunEnd) => Effect.Effect<void>;
	readonly ended: (run: string) => Effect.Effect<RunEnd | null>;
	readonly stands: (run: string) => Effect.Effect<Standing>;
	readonly own: (person: string) => Effect.Effect<readonly OwnRow[]>;
	readonly leftOut: (run: string) => Effect.Effect<readonly LeftOutLine[]>;
	readonly erase: (resource: string, ids: readonly string[]) => Effect.Effect<void>;
	readonly erasing: (resource: string) => Effect.Effect<number>;
	readonly erased: (resource: string) => Effect.Effect<void>;
	readonly forget: (run: string) => Effect.Effect<void>;
}

interface Line {
	readonly mark: string;
	id: string | null;
	input: string | null;
	settled: Settled | null;
	tries: number;
	cut: boolean;
	due: number;
	readonly at: number;
	readonly line: number;
	readonly revision: number | null;
	key: string | null;
	met: readonly string[];
	cells: string | null;
}

export interface Held extends Started {
	turn: number;
	readonly began: number;
	asked: number;
	due: number;
	busy: number;
	begun: number;
	end: (RunEnd & Pick<OwnRow, 'done' | 'left' | 'leftOut'>) | null;
	reads: ReadonlySet<string>;
	stale: boolean;
	lines: Line[] | null;
	total: number | null;
	taken: number;
	progress: Progress | null;
	readonly steps: Map<string, string>;
	result: Result | null;
	file: string | null;
	spent: readonly string[];
	erased: boolean;
	forgotten: boolean;
}

const EMPTY = { input: null, key: null, cells: null };

const laneOf = (held: Pick<Held, 'lane'> | undefined): Lane => held?.lane ?? 'actions';

const allSpent = ({ file, spent }: Pick<Held, 'file' | 'spent'>) => ({
	file: null,
	spent: file === null ? spent : [...spent, file]
});

const waitAfter = (waits: Waits, attempts: number) => (waits[attempts - 1] ?? 0) * 1000;

export const memoryRuns = (
	runs = new Map<string, Held>(),
	deletedFrom: (resource: string) => readonly string[] = () => []
): RunRows => {
	let turns = 0;
	const at = <A>(run: string, otherwise: A, change: (held: Held, now: number) => A) =>
		Effect.map(Clock.currentTimeMillis, (now) => {
			const held = runs.get(run);
			return held ? change(held, now) : otherwise;
		});
	const change = (run: string, change: (held: Held, now: number) => Partial<Held>) =>
		at(run, undefined, (held, now) => void Object.assign(held, change(held, now)));
	const openIn = ({ lines }: Held, ids?: readonly string[]) =>
		(lines ?? []).flatMap((line) => {
			const { id, settled } = line;
			return id !== null && settled === null && (!ids || ids.includes(id)) ? [{ line, id }] : [];
		});
	const changeOpen = (
		run: string,
		ids: readonly string[],
		changed: (line: Line, now: number) => Partial<Line>
	) =>
		at(run, undefined, (held, now) => {
			for (const { line } of openIn(held, ids)) Object.assign(line, changed(line, now));
		});
	const others = (run: string, lane: Lane, now: number) =>
		[...runs].flatMap(([id, held]) =>
			id !== run &&
			laneOf(held) === lane &&
			held.end === null &&
			(held.busy > now || held.asked > now - ALIVE * 1000)
				? [held]
				: []
		);
	const isBefore = (one: Held, other: Held, now: number) =>
		one.busy > now || (one.turn < other.turn && !one.stale && one.due <= now);
	const standingOf = (run: string, held: Held | undefined, now: number): Standing => {
		const beside = others(run, laneOf(held), now);
		const lines = held?.lines ?? [];
		const before = beside.filter((other) => !held || isBefore(other, held, now)).length;
		const isBehind = laneOf(held) === 'works' && before > 0 && !(held && held.busy > now);
		return {
			total: isBehind ? null : (held?.total ?? held?.progress?.of ?? null),
			settled: held?.total
				? held.total - lines.filter(({ settled }) => settled === null).length
				: (held?.progress?.done ?? 0),
			done: lines.filter(({ settled }) => settled?.outcome === 'done').length,
			before,
			beside: beside.length
		};
	};
	const tallyOf = ({ lines }: Held) => {
		const [done, left] = [
			(lines ?? []).filter(({ settled }) => settled?.outcome === 'done').length,
			(lines ?? []).filter(({ settled }) => settled === null).length
		];
		return { done, left, leftOut: (lines ?? []).length - done - left };
	};
	const atWork = (run: string, taken: number, change: (held: Held) => void) =>
		at(run, false, (held) => {
			if (held.taken !== taken || held.stale || held.end) return false;
			change(held);
			return true;
		});
	const emptied = (held: Held, ids: readonly string[]) => {
		for (const line of held.lines ?? []) {
			if (![line.id, ...line.met].some((id) => id !== null && ids.includes(id))) continue;
			const isDeleted = line.cut && held.action === 'Delete';
			const outcome = line.settled?.outcome ?? (isDeleted ? 'done' : 'gone');
			Object.assign(line, { ...EMPTY, id: null, met: [], settled: { outcome, reason: null } });
		}
	};
	const emptyDeleted = (held: Held) => emptied(held, [...held.reads].flatMap(deletedFrom));
	const readersOf = (resource: string) =>
		[...runs.values()].filter(({ reads }) => reads.has(resource));

	return {
		enter: (run, started) =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				if (runs.has(run)) return;
				runs.set(run, {
					...started,
					turn: (turns += 1),
					began: now,
					asked: now,
					due: now,
					busy: 0,
					begun: 0,
					end: null,
					reads: new Set(),
					stale: false,
					lines: null,
					total: null,
					taken: 0,
					progress: null,
					steps: new Map(),
					result: null,
					file: null,
					spent: [],
					erased: false,
					forgotten: false
				});
			}),
		turn: (run) =>
			at(run, { ahead: 0, wait: 0, taken: 0 }, (held, now) => {
				held.asked = now;
				const wait = (held.due - now) / 1000;
				if (held.stale || wait > 0)
					return { ahead: 0, wait: Math.max(wait, 0.25), taken: held.taken };
				const ahead = others(run, laneOf(held), now).filter((other) =>
					isBefore(other, held, now)
				).length;
				if (ahead === 0) Object.assign(held, { busy: now + LEASE * 1000, taken: held.taken + 1 });
				return { ahead, wait: 0, taken: held.taken };
			}),
		hold: (run, taken, waits, progress) =>
			at(run, { stale: true }, (held, now) => {
				if (held.taken !== taken) return { stale: true };
				Object.assign(held, {
					asked: now,
					busy: now + LEASE * 1000,
					due: now + waitAfter(waits, held.begun),
					progress: progress ?? held.progress
				});
				return { stale: held.stale };
			}),
		leave: (run, taken) =>
			change(run, (held) => (held.taken === taken ? { busy: 0, turn: (turns += 1) } : {})),
		rest: (run, seconds) => change(run, (_, now) => ({ due: now + seconds * 1000 })),
		age: (run) => at(run, 0, ({ began }, now) => (now - began) / 1000),
		begin: (run, waits) =>
			at(run, 0, (held, now) => {
				held.begun += 1;
				if (laneOf(held) === 'works') held.progress ??= { done: 0, of: 0 };
				held.due = now + waitAfter(waits, held.begun);
				return held.begun;
			}),
		again: (run, waits) =>
			change(run, ({ begun }, now) => ({ due: now + waitAfter(waits, begun) })),
		giveBack: (run) => change(run, ({ begun }, due) => ({ begun: Math.max(begun - 1, 0), due })),
		plan: (run, planned) =>
			at(run, false, (held, now) => {
				if (held.total !== null || held.stale || held.end) return false;
				const lines = planned.map((line, at) => ({
					...line,
					...EMPTY,
					input: line.input,
					at,
					line: at,
					revision: null,
					met: [],
					mark: crypto.randomUUID(),
					tries: 0,
					cut: false,
					due: now
				}));
				Object.assign(held, { lines, total: lines.length, begun: 0, due: now });
				emptyDeleted(held);
				return true;
			}),
		take: (run, taken) =>
			at(run, undefined, (held, due) => {
				if (held.end) return;
				const lines = (held.lines ??= []);
				const known = new Set(lines.map(({ at }) => at));
				for (const line of taken)
					if (!known.has(line.at))
						lines.push({ ...line, mark: crypto.randomUUID(), tries: 0, cut: false, due });
				lines.sort((a, b) => a.at - b.at);
				emptyDeleted(held);
			}),
		seal: (run, reasonOf) =>
			at(run, undefined, (held, due) => {
				if (held.total !== null || held.end) return;
				const lines = held.lines ?? [];
				const [ids, keys] = [new Map<string, number>(), new Map<string, number>()];
				const open = openIn(held);
				for (const [key, sharing] of Map.groupBy(lines, ({ key }) => key)) {
					if (key === null || sharing.length === 1) continue;
					const ids =
						sharing.length > MOST_LINKED
							? open.flatMap(({ line, id }) => (line.key === key ? [id] : [])).slice(0, 1)
							: sharing.flatMap(({ id, met }) => (id === null ? met : [id, ...met]));
					for (const line of sharing)
						line.met = [...new Set([...line.met, ...ids])].filter((id) => id !== line.id);
				}
				for (const { line, id } of open) {
					const byKey = line.key === null ? undefined : keys.get(line.key);
					const byId = ids.get(id);
					const first = byKey ?? byId;
					if (byId === undefined) ids.set(id, line.line);
					if (line.key !== null && byKey === undefined) keys.set(line.key, line.line);
					if (first === undefined) continue;
					const reason = reasonOf({ id, line: first, key: byKey === undefined ? null : line.key });
					Object.assign(line, { input: null, settled: { outcome: 'refused', reason } });
				}
				for (const line of lines) if (line.settled) line.key = null;
				Object.assign(held, { lines, total: open.length, due });
			}),
		made: (run) =>
			at(run, [], ({ lines }) =>
				(lines ?? []).flatMap(({ id, revision, settled }) =>
					id !== null && revision === null && settled?.outcome === 'done' ? [id] : []
				)
			),
		stray: (run, after, take) =>
			at(run, [], ({ lines }) =>
				(lines ?? [])
					.flatMap(({ at, line, cells, settled }) =>
						at > after && cells !== null
							? [
									{
										at,
										line,
										cells,
										outcome: settled?.outcome ?? null,
										reason: settled?.reason ?? null
									}
								]
							: []
					)
					.slice(0, take)
			),
		open: (run, most) =>
			at(run, [], (held, now) => {
				const open = openIn(held).filter(({ line }) => line.due <= now);
				return [...open.filter(({ line }) => !line.cut), ...open.filter(({ line }) => line.cut)]
					.slice(0, most)
					.map(({ id, line: { mark, revision, input, tries, cut } }) => ({
						id,
						revision,
						mark,
						input: input ?? '',
						tries,
						cut
					}));
			}),
		left: (run) =>
			at(run, { count: 0, wait: 0 }, (held, now) => {
				const open = openIn(held);
				const first = open.reduce((least, { line }) => Math.min(least, line.due), Infinity);
				return { count: open.length, wait: open.length > 0 ? Math.max(0, first - now) / 1000 : 0 };
			}),
		settle: (run, settled) =>
			at(run, undefined, (held) => {
				const known = new Map(
					settled.map(({ id, met = [], ...said }) => [id, { met, said }] as const)
				);
				for (const { line, id } of openIn(held)) {
					const found = known.get(id);
					if (!found) continue;
					const { outcome, reason } = found.said;
					Object.assign(line, {
						settled: { outcome, reason },
						input: null,
						key: null,
						met: outcome === 'done' ? [] : [...line.met, ...found.met],
						cells: outcome === 'done' ? null : line.cells
					});
				}
				if (settled.some(({ met = [] }) => met.length > 0)) {
					for (const line of held.lines ?? [])
						line.met = [...line.met, ...line.met.flatMap((id) => known.get(id)?.met ?? [])];
					emptyDeleted(held);
				}
				const done = settled.flatMap(({ mark, outcome }) => (outcome === 'done' ? [mark] : []));
				for (const line of held.lines ?? [])
					if (line.id === null && line.settled?.outcome === 'gone' && done.includes(line.mark))
						line.settled = { outcome: 'done', reason: null };
			}),
		sending: (run, id, waits) =>
			changeOpen(run, [id], ({ tries }, now) => ({
				tries: tries + 1,
				cut: true,
				due: now + waitAfter(waits, tries + 1)
			})),
		later: (run, ids, waits) =>
			changeOpen(run, ids, ({ tries }, now) => ({
				cut: false,
				due: now + waitAfter(waits, tries)
			})),
		unsent: (run, ids) =>
			changeOpen(run, ids, ({ tries }, due) => ({
				cut: false,
				tries: Math.max(tries - 1, 0),
				due
			})),
		reads: (run, resource) =>
			change(run, ({ reads }) => ({ reads: new Set([...reads, resource]) })),
		readBy: (run) => at(run, [], ({ reads }) => [...reads]),
		answer: (run, step) =>
			at(run, null, ({ stale, steps }) => (stale ? null : (steps.get(step) ?? null))),
		remember: (run, taken, step, answer) =>
			atWork(run, taken, ({ steps }) => steps.set(step, answer)),
		writes: (run, taken, file) =>
			atWork(run, taken, (held) => Object.assign(held, allSpent(held), { file })),
		spend: (run, file) =>
			change(run, (held) =>
				held.end && held.file === file
					? {}
					: {
							file: held.file === file ? null : held.file,
							spent: [...held.spent.filter((each) => each !== file), file]
						}
			),
		finish: (run, taken, result) =>
			atWork(run, taken, (held) => {
				const end = { how: 'done' as const, reason: null, ...tallyOf(held) };
				Object.assign(held, { result, end, erased: false, busy: 0 });
			}),
		result: (run) =>
			at(run, { result: null, erased: false, reads: [] }, ({ result, erased, reads }) => ({
				result,
				erased,
				reads: [...reads]
			})),
		spentFiles: (run) => at(run, [], ({ spent }) => spent),
		erasedFiles: (resource) =>
			Effect.sync(() =>
				[...runs.values()].flatMap(({ reads, spent, forgotten }) =>
					reads.has(resource) ? spent.map((file) => ({ file, forgotten })) : []
				)
			),
		fileGone: (run, file) =>
			at(run, undefined, (held) => {
				held.spent = held.spent.filter((each) => each !== file);
				if (held.forgotten && held.spent.length === 0) runs.delete(run);
			}),
		end: (run, end) =>
			at(run, undefined, (held) => {
				if (held.total === null) held.lines = null;
				for (const line of held.lines ?? []) Object.assign(line, { input: null, key: null });
				if (!held.end) Object.assign(held, allSpent(held));
				const ended = held.end ?? { ...end, ...tallyOf(held) };
				Object.assign(held, { end: ended, busy: 0, stale: false });
			}),
		ended: (run) => at(run, null, ({ end }) => end && { how: end.how, reason: end.reason }),
		stands: (run) =>
			Effect.map(Clock.currentTimeMillis, (now) => standingOf(run, runs.get(run), now)),
		own: (person) =>
			Effect.map(Clock.currentTimeMillis, (now) =>
				[...runs]
					.filter(([, held]) => held.person === person && !held.forgotten)
					.sort(
						([, a], [, b]) =>
							Number(a.end !== null) - Number(b.end !== null) ||
							b.began - a.began ||
							b.turn - a.turn
					)
					.slice(0, MOST_OWN)
					.map(([id, held]) => {
						const { resource, action, began, chosen, end, result, erased, reads } = held;
						return {
							id,
							resource,
							action,
							began,
							count: held.total ?? chosen,
							...standingOf(id, held, now),
							...(end ? Struct.pick(end, ['done', 'left', 'leftOut']) : tallyOf(held)),
							end: end && { how: end.how, reason: end.reason },
							made: result && 'text' in result ? 'text' : result,
							erased,
							reads: [...reads]
						};
					})
			),
		leftOut: (run) =>
			at(run, [], ({ lines }) =>
				(lines ?? []).flatMap(({ id, settled }) =>
					settled?.outcome === 'done' ? [] : [{ id, settled }]
				)
			),
		erase: (resource, ids) =>
			Effect.sync(() => {
				for (const held of readersOf(resource)) {
					held.stale = held.end === null && held.total === null;
					held.erased = true;
					held.result = null;
					Object.assign(held, allSpent(held));
					held.steps.clear();
					emptied(held, ids);
				}
			}),
		erasing: (resource) =>
			Effect.map(
				Clock.currentTimeMillis,
				(now) => readersOf(resource).filter(({ stale, busy }) => stale && busy > now).length
			),
		erased: (resource) =>
			Effect.map(Clock.currentTimeMillis, (due) => {
				for (const held of readersOf(resource))
					if (held.stale && held.busy <= due)
						Object.assign(held, { due, stale: false, taken: held.taken + 1 });
			}),
		forget: (run) =>
			at(run, undefined, (held) => {
				Object.assign(held, allSpent(held));
				if (held.spent.length === 0) return void runs.delete(run);
				held.steps.clear();
				Object.assign(held, { person: '', forgotten: true, lines: null, result: null });
			})
	};
};
