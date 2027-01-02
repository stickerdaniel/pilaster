import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { openBuilt } from '../preview.ts';

const FOUND = 1;
const UNFINISHED = 2;
const HELD = 0;
const VIOLATED = 2;
const SCREENS = { desktop: [1280, 800], phone: [390, 844] } as const;
const TOOL = join(import.meta.dirname, '../node_modules/.bin/bombadil');

const { values } = parseArgs({
	options: {
		seconds: { type: 'string', default: '180' },
		out: { type: 'string', default: join(import.meta.dirname, 'dist') },
		first: { type: 'boolean', default: false }
	}
});

const Line = Schema.Struct({
	index: Schema.Number,
	metadata: Schema.Struct({
		state: Schema.Struct({ url: Schema.String }),
		snapshots: Schema.Array(
			Schema.Struct({ name: Schema.NullOr(Schema.String), value: Schema.Unknown })
		),
		violations: Schema.Array(Schema.Struct({ name: Schema.String }))
	})
});
const Cells = Schema.Struct({
	window: Schema.Struct({ inner: Schema.Struct({ width: Schema.Number }) }),
	page: Schema.Struct({ isEmpty: Schema.Boolean, isLocked: Schema.Boolean }),
	focus: Schema.Struct({ isOnButton: Schema.Boolean }),
	activated: Schema.Boolean,
	shop: Schema.Struct({ isOpen: Schema.Boolean })
});
const lineOf = Schema.decodeUnknownOption(Schema.fromJsonString(Line));
const cellsOf = Schema.decodeUnknownSync(Cells);

interface State {
	readonly at: string;
	readonly path: string;
	readonly broken: readonly string[];
	readonly cells: typeof Cells.Type;
}
type Happened = (state: State, before: State | undefined) => boolean;

const always: Happened = () => true;
const HAPPENED: Readonly<Record<string, Happened>> = {
	noUncaughtExceptions: always,
	noUnhandledPromiseRejections: always,
	noConsoleErrors: always,
	serverAnswers: always,
	pageShowsText: ({ cells }) => cells.page.isEmpty,
	pageFitsItsWidth: ({ cells }) => cells.window.inner.width < 768,
	pageIsFreeWithoutDialog: ({ cells }) => cells.page.isLocked,
	focusSurvivesAButton: ({ cells }, before) =>
		cells.activated && before?.cells.focus.isOnButton === true,
	shopStaysOpen: ({ cells }) => !cells.shop.isOpen
};

const statesOf = async (file: string): Promise<readonly State[]> => {
	const { stdout } = await promisify(execFile)(TOOL, ['trace', file, '--json'], {
		maxBuffer: 2 ** 30
	});
	return stdout.split('\n').flatMap((line) =>
		Option.match(lineOf(line), {
			onNone: () => [],
			onSome: ({ index, metadata: { state, snapshots, violations } }) => [
				{
					at: `${file} --state ${index}`,
					path: new URL(state.url).pathname,
					broken: violations.map(({ name }) => name),
					cells: cellsOf(Object.fromEntries(snapshots.map(({ name, value }) => [name, value])))
				}
			]
		})
	);
};

const walk = (address: string, folder: string, name: string, [width, height]: readonly number[]) =>
	new Promise<number | null>((resolve, reject) => {
		const log = createWriteStream(join(folder, `${name}.log`));
		const tool = spawn(
			TOOL,
			[
				'browser',
				'fuzz',
				'--headless',
				...Object.entries({
					'instrument-javascript': '',
					width,
					height,
					'time-limit-fuzz': `${values.seconds}s`,
					'time-limit-run': '60s',
					'output-path': join(folder, `${name}.bin`),
					'allow-url': `${address}*`
				}).flatMap(([option, value]) => [`--${option}`, `${value}`]),
				...(values.first ? ['--exit-on-violation'] : []),
				`${address}sales`,
				join(import.meta.dirname, 'shop.ts')
			],
			{ stdio: ['ignore', 'pipe', 'pipe'] }
		);
		tool.stdout.pipe(log, { end: false });
		tool.stderr.pipe(log, { end: false });
		tool.on('error', reject).on('close', (code) => log.end(() => resolve(code)));
	});

const folder = join(values.out, new Date().toISOString().replaceAll(':', '-'));
await mkdir(folder, { recursive: true });
const { address, close } = await openBuilt();
const ends = await Promise.all(
	Object.entries(SCREENS).map(([name, size]) => walk(address, folder, name, size))
).finally(close);

const files = (await readdir(folder)).filter((name) => name.endsWith('.bin'));
const walks = await Promise.all(files.map((name) => statesOf(join(folder, name))));
const states = walks.flat();
console.log(
	`${states.length} states on ${new Set(states.map(({ path }) => path)).size} pages in ${walks.length} walks`
);
for (const [name, happened] of Object.entries(HAPPENED)) {
	const broken = states.filter((state) => state.broken.includes(name));
	const tried = walks.flatMap((walk) =>
		walk.filter((state, index) => happened(state, walk[index - 1]))
	);
	console.log(
		`${broken.length > 0 ? 'BROKEN' : tried.length > 0 ? 'held' : 'NOT TESTED'} ${name}, tried ${tried.length} times`
	);
	for (const { at, path } of broken.slice(0, 3)) console.log(`  ${path}, bombadil trace ${at}`);
}
console.log('tool ended with', ends);
const isWhole = states.length > 0 && ends.every((end) => end === HELD || end === VIOLATED);
const found = states.some(({ broken }) => broken.length > 0);
process.exitCode = found ? FOUND : isWhole ? 0 : UNFINISHED;
