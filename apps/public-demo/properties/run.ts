import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { openBuilt } from '../preview.ts';

const HELD = 0;
const UNFINISHED = 1;
const VIOLATED = 2;
const STEPS = 15;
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
		timestamp: Schema.Number,
		action: Schema.NullOr(
			Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.Unknown)])
		),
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
const targetOf = Schema.decodeUnknownOption(
	Schema.Struct({
		fingerprint: Schema.Struct({
			tag: Schema.String,
			accessible_name: Schema.optionalKey(Schema.String),
			text_content: Schema.optionalKey(Schema.String)
		})
	})
);

const stepOf = (action: (typeof Line.Type)['metadata']['action']) => {
	if (action === null || typeof action === 'string') return action ?? 'Start';
	return Object.entries(action)
		.map(([kind, details]) =>
			Option.match(targetOf(details), {
				onNone: () => `${kind} ${JSON.stringify(details)}`,
				onSome: ({ fingerprint: { tag, accessible_name, text_content } }) =>
					`${kind} ${tag} ${JSON.stringify((accessible_name ?? text_content ?? '').slice(0, 80))}`
			})
		)
		.join(', ')
		.replaceAll('`', "'");
};

interface State {
	readonly file: string;
	readonly index: number;
	readonly seconds: number;
	readonly step: string;
	readonly path: string;
	readonly broken: readonly string[];
	readonly cells: typeof Cells.Type;
}
type Happened = (state: State, before: State | undefined) => boolean;

const always: Happened = () => true;
const PROPERTIES: Readonly<Record<string, readonly [says: string, happened: Happened]>> = {
	noUncaughtExceptions: ['No exception stays uncaught.', always],
	noUnhandledPromiseRejections: ['No rejected promise stays unhandled.', always],
	noConsoleErrors: ['The console has no error.', always],
	serverAnswers: ['No message says that the server did not answer.', always],
	pageShowsText: ['A page shows text within 10 seconds.', ({ cells }) => cells.page.isEmpty],
	pageFitsItsWidth: [
		'A page is as wide as its window within 3 seconds.',
		({ cells }) => cells.window.inner.width < 768
	],
	pageIsFreeWithoutDialog: [
		'A person can scroll within 3 seconds after the last dialog has closed.',
		({ cells }) => cells.page.isLocked
	],
	focusSurvivesAButton: [
		'The focus is on the page within 2 seconds after Enter or Space on a button.',
		({ cells }, before) => cells.activated && before?.cells.focus.isOnButton === true
	],
	shopStaysOpen: ['The shop is open within 10 seconds.', ({ cells }) => !cells.shop.isOpen]
};

const statesOf = async (file: string): Promise<readonly State[]> => {
	const { stdout } = await promisify(execFile)(TOOL, ['trace', file, '--json'], {
		maxBuffer: 2 ** 30
	});
	return stdout.split('\n').flatMap((line) =>
		Option.match(lineOf(line), {
			onNone: () => [],
			onSome: ({ index, metadata: { timestamp, action, state, snapshots, violations } }) => [
				{
					file,
					index,
					seconds: timestamp / 1e6,
					step: stepOf(action),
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

const report = async (folder: string, name: string, says: string, walk: readonly State[]) => {
	const at = walk.findIndex(({ broken }) => broken.includes(name));
	const state = walk[at];
	if (!state) return;
	const { file, index, path, cells } = state;
	const steps = walk.slice(0, at + 1).filter(({ step }) => step !== 'Wait');
	await mkdir(join(folder, name), { recursive: true });
	await copyFile(file, join(folder, `${name}.bin`));
	const from = Math.max(0, (steps.at(-1)?.index ?? index) - 2);
	await promisify(execFile)(
		TOOL,
		[
			'trace',
			file,
			'--json',
			'--state',
			`${from}..${index + 1}`,
			'--screenshots',
			join(folder, name)
		],
		{ maxBuffer: 2 ** 30 }
	);
	await writeFile(
		join(folder, `${name}.md`),
		`${says} In this walk that is wrong on \`${path}\`, in a window of ${cells.window.inner.width} px.

The last steps, without the waits:

\`\`\`
${steps
	.slice(-STEPS)
	.map(({ step }) => step)
	.join('\n')}
\`\`\`

It is state ${index} in \`${name}.bin\`: \`bunx bombadil trace ${name}.bin --json --state ${index}\` in \`apps/public-demo\`.
`
	);
};

const folder = join(values.out, new Date().toISOString().replaceAll(':', '-'));
await mkdir(folder, { recursive: true });
const { address, close } = await openBuilt();
const ends = await Promise.all(
	Object.entries(SCREENS).map(async ([name, size]) => ({
		name,
		end: await walk(address, folder, name, size)
	}))
).finally(close);

const files = (await readdir(folder)).filter((name) => name.endsWith('.bin'));
const windows = await Promise.all(
	ends.map(async ({ name, end }) => {
		const own = files.filter((file) => file.startsWith(`${name}-`));
		const walks = await Promise.all(own.map((file) => statesOf(join(folder, file))));
		const spans = walks.map((walk) => (walk.at(-1)?.seconds ?? 0) - (walk[0]?.seconds ?? 0));
		return { name, end, walks, seconds: Math.round(spans.reduce((sum, span) => sum + span, 0)) };
	})
);
const walks = windows.flatMap(({ walks }) => walks);
const states = walks.flat();
console.log(
	`${states.length} states on ${new Set(states.map(({ path }) => path)).size} pages in ${walks.length} walks`
);
for (const [name, [says, happened]] of Object.entries(PROPERTIES)) {
	const broken = walks.find((walk) => walk.some((state) => state.broken.includes(name)));
	const tried = walks.flatMap((walk) =>
		walk.filter((state, index) => happened(state, walk[index - 1]))
	);
	const verdict = broken ? 'BROKEN' : tried.length > 0 ? 'held' : 'NOT TESTED';
	console.log(`${verdict} ${name}, tried ${tried.length} times`);
	if (!broken) continue;
	await report(join(folder, 'found'), name, says, broken);
	console.log(`  ${join(folder, 'found', name)}.md`);
}
for (const { name, end, seconds } of windows)
	console.log(`${name} walked ${seconds} of ${values.seconds} seconds, the tool ended with ${end}`);
const brokenIn = (states: readonly State[]) => states.flatMap(({ broken }) => broken);
const isWhole = windows.every(({ end, walks, seconds }) => {
	const broken = brokenIn(walks.flat());
	if (end === VIOLATED) return broken.length > 0 && broken.every((name) => name in PROPERTIES);
	return end === HELD && seconds >= Number(values.seconds) / 2;
});
process.exitCode = !isWhole ? UNFINISHED : brokenIn(states).length > 0 ? VIOLATED : HELD;
