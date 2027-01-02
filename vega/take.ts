import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blocksOf } from './blocks-of.ts';
import { classesOf } from './classes-of.ts';

export interface Part {
	readonly from?: string;
	readonly takes: readonly string[];
	readonly digest: string;
}
interface Taken {
	readonly parts: Readonly<Record<string, Part>>;
	readonly styles: Part;
}
interface Classes {
	[name: string]: string | Classes;
}

const CLASSES = 'https://ui.shadcn.com/r/styles/base-vega';
const STYLES =
	'https://raw.githubusercontent.com/shadcn-ui/ui/main/packages/shadcn/src/tailwind.css';
const PARTS = join(import.meta.dirname, 'parts.json');
export const SHADCN = join(import.meta.dirname, '../packages/components/src/shadcn');
export const UI = join(import.meta.dirname, '../packages/ui/src');

const readTaken = async (): Promise<Taken> => JSON.parse(await readFile(PARTS, 'utf8'));

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');

export const digestOf = (classes: object) =>
	hashOf(JSON.stringify(Object.entries(classes).sort(([a], [b]) => (a < b ? -1 : 1))));

export const digestOfStyles = (css: string) =>
	hashOf(css.replaceAll('"', "'").replaceAll(/\s+/g, ' ').trim());

const fetched = async (address: string) => {
	const answer = await fetch(address);
	if (!answer.ok) throw new Error(`${address}: ${answer.status}`);
	return answer;
};

const camel = (name: string) =>
	name.replaceAll(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

const pick = (takes: readonly string[], found: ReadonlyMap<string, string>) => {
	const picked: Classes = {};
	for (const take of takes) {
		const [name = '', alias = name] = take.split(' as ');
		const text = found.get(name);
		if (text === undefined) throw new Error(`shadcn has no classes for ${name}`);
		const [first = '', ...rest] = alias.split('.');
		const last = rest.pop();
		if (last === undefined) {
			picked[camel(first)] = text;
			continue;
		}
		let group = picked;
		for (const key of [camel(first), ...rest]) group = (group[key] ??= {}) as Classes;
		group[last] = text;
	}
	return picked;
};

const takeClasses = async ([name, part]: readonly [string, Part]) => {
	const answer = await fetched(`${CLASSES}/${part.from ?? name}.json`);
	const { files }: { readonly files: ReadonlyArray<{ readonly content: string }> } =
		await answer.json();
	const classes = pick(part.takes, classesOf(files.map(({ content }) => content).join('\n')));
	const lines = Object.entries(classes).map(
		([each, value]) => `export const ${each} = ${JSON.stringify(value)};\n`
	);
	await writeFile(join(SHADCN, 'vega', `${name}.ts`), lines.join(''));
	return [name, { ...part, digest: digestOf(classes) }] as const;
};

const takeStyles = async (styles: Part) => {
	const found = new Map(blocksOf(await (await fetched(STYLES)).text()));
	const css = styles.takes
		.map((head) => {
			const body = found.get(head);
			if (body === undefined) throw new Error(`shadcn has no styles for ${head}`);
			return `${head} {\n${body}\n}\n`;
		})
		.join('\n');
	await writeFile(join(UI, 'vega.css'), css);
	return { ...styles, digest: digestOfStyles(css) };
};

if (import.meta.main) {
	const folder = join(SHADCN, 'vega');
	await mkdir(folder, { recursive: true });
	const { parts, styles } = await readTaken();
	const taken = {
		parts: Object.fromEntries(await Promise.all(Object.entries(parts).map(takeClasses))),
		styles: await takeStyles(styles)
	};
	await writeFile(PARTS, JSON.stringify(taken));
	execFileSync('bun', ['fmt', PARTS, folder, join(UI, 'vega.css')], { stdio: 'ignore' });
}
