import { glob, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { __unstable__loadDesignSystem } from '@tailwindcss/node';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { blocksOf } from './blocks-of.ts';
import differences from './differences.json' with { type: 'json' };
import taken from './parts.json' with { type: 'json' };
import { digestOf, digestOfStyles, SHADCN, UI } from './take.ts';

const { parts, styles } = taken;
const ROOT = join(import.meta.dirname, '..');
const THEME = join(UI, 'theme.css');
const NEVER_HERE = new Set(['data-state', 'data-inset', 'data-snap-points']);
const COMPARES = new Set([
	ts.SyntaxKind.EqualsEqualsEqualsToken,
	ts.SyntaxKind.ExclamationEqualsEqualsToken
]);

const strangersIn = (source: string) => {
	const file = ts.createSourceFile('part.ts', source, ts.ScriptTarget.Latest, true);
	const from = new Map<string, string>();
	const values = new Map<string, ts.Node>();
	const strangers = new Set<string>();
	const read = (node: ts.Node, seen: readonly string[] = []) => {
		if (ts.isBinaryExpression(node) && COMPARES.has(node.operatorToken.kind)) return;
		if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
			strangers.add(node.getText());
		else if (ts.isPropertyAccessExpression(node)) read(node.expression, seen);
		else if (ts.isIdentifier(node)) {
			const origin = from.get(node.text);
			const value = values.get(node.text);
			if (origin) {
				if (!/\/(vega\/[\w-]+|utils)\.ts$/.test(origin)) strangers.add(node.text);
			} else if (value && !seen.includes(node.text)) read(value, [...seen, node.text]);
		} else ts.forEachChild(node, (child) => read(child, seen));
	};
	const learn = (node: ts.Node) => {
		if (ts.isImportDeclaration(node))
			node.importClause?.namedBindings?.forEachChild((each) => {
				if (ts.isImportSpecifier(each))
					from.set(each.name.text, (node.moduleSpecifier as ts.StringLiteral).text);
			});
		if (ts.isVariableDeclaration(node) && node.initializer) {
			const value = node.initializer;
			if (ts.isIdentifier(node.name)) values.set(node.name.text, value);
			else
				for (const each of node.name.elements)
					if (ts.isBindingElement(each)) values.set(each.name.getText(), value);
		}
		ts.forEachChild(node, learn);
	};
	const walk = (node: ts.Node) => {
		if (ts.isCallExpression(node)) {
			const called = node.expression;
			const name = ts.isPropertyAccessExpression(called) ? called.name.text : called.getText();
			const first = { class: 0, cn: 0, Icon: 2 }[name];
			if (first !== undefined) node.arguments.slice(first).forEach((each) => read(each));
		}
		ts.forEachChild(node, walk);
	};
	learn(file);
	walk(file);
	return [...strangers];
};

const classesIn = (value: unknown): readonly string[] =>
	typeof value === 'string'
		? value.split(' ')
		: Object.values(value as Readonly<Record<string, unknown>>).flatMap(classesIn);

const inOneLine = (css: string) => css.replaceAll(/\s+/g, ' ');

const rulesIn = (css: string, around = ''): ReadonlyArray<readonly [string, string]> =>
	blocksOf(css).flatMap(([head, body]) =>
		/^@(layer|media|supports)/.test(head)
			? rulesIn(body, `${around}${head} `)
			: [[inOneLine(head), `${around}{ ${inOneLine(body)} }`] as const]
	);

const designOf = (css: string) =>
	__unstable__loadDesignSystem(`@import 'tailwindcss';\n${css}`, {
		base: join(ROOT, 'apps/demo')
	});

const partOf = (name: string): Promise<object> => import(join(SHADCN, 'vega', `${name}.ts`));

test.each(Object.entries(parts))(
	'the classes of %s are as shadcn wrote them',
	async (name, { digest }) => {
		expect(
			digestOf(await partOf(name)),
			`vega/${name}.ts differs from shadcn. "bun run vega" brings its classes back. A class of our own goes to the caller or into differences.css.`
		).toBe(digest);
	}
);

test('the variants are as shadcn wrote them', async () => {
	expect(
		digestOfStyles(await readFile(join(UI, 'vega.css'), 'utf8')),
		'vega.css differs from shadcn. "bun run vega" brings its variants back.'
	).toBe(styles.digest);
});

const partsIn = (source: string) =>
	[...source.matchAll(/from '[./\w]*\/vega\/([\w-]+)\.ts'/g)].map(([, name]) => name);

test('a part is drawn with the classes of shadcn alone', async () => {
	const files = await Array.fromAsync(glob(join(SHADCN, '{.,..}/*.ts')));
	const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')));
	expect([...new Set(sources.flatMap(partsIn))].sort()).toEqual(Object.keys(parts).sort());
	const strangers = files.flatMap((file, at) => {
		const source = sources[at] ?? '';
		if (dirname(file) !== SHADCN || basename(file) === 'utils.ts') return [];
		return partsIn(source).length === 0
			? [`${basename(file)} takes no class of shadcn`]
			: strangersIn(source).map((each) => `${basename(file)} holds ${each}`);
	});
	expect(strangers).toEqual([]);
});

test('each class of shadcn gives the rule that it gives in shadcn', async () => {
	const theme = await readFile(THEME, 'utf8');
	const tokens = theme.match(/^@(theme inline \{[^}]*\}|custom-variant dark [^;]*;)/gm) ?? [];
	const [ours, shadcn] = await Promise.all([
		designOf(`@import '${THEME}';`),
		designOf(
			[
				`@import '${createRequire(THEME).resolve('tw-animate-css')}';`,
				`@import '${join(UI, 'vega.css')}';`,
				...tokens
			].join('\n')
		)
	]);
	const classes = (await Promise.all(Object.keys(parts).map(partOf)))
		.flatMap(classesIn)
		.filter((each) => !/^(group|peer)(\/|$)/.test(each));
	const rules = shadcn.candidatesToCss(classes);
	expect(classes.filter((_, at) => rules[at] === null)).toEqual([]);
	expect(ours.candidatesToCss(classes)).toEqual(rules);
});

test('each state that a class of shadcn waits for is one that a part can have', async () => {
	const kit = join(createRequire(join(SHADCN, 'button.ts')).resolve('effect/ui/kit'), '..');
	const sources = await Promise.all(
		[join(kit, '**/*.js'), join(SHADCN, '{.,..}/*.ts')].map(async (pattern) =>
			Promise.all((await Array.fromAsync(glob(pattern))).map((file) => readFile(file, 'utf8')))
		)
	);
	const written = new Set(
		sources
			.flat()
			.flatMap((source) => [...source.matchAll(/["'](data-[\w-]+)["']/g)].map(([, name]) => name))
	);
	const design = await designOf(`@import '${THEME}';`);
	const states = (await Promise.all(Object.keys(parts).map(partOf)))
		.flatMap(classesIn)
		.filter((each) => /^(.+:)?(group-|peer-|not-)*data-/.test(each));
	const waiting = design
		.candidatesToCss(states)
		.flatMap((rule, at) =>
			[...(rule ?? '').matchAll(/\[(data-[\w-]+)/g)]
				.filter(([, name]) => !NEVER_HERE.has(name ?? '') && !written.has(name))
				.map(([, name]) => `${states[at]} waits for ${name}`)
		);
	expect(waiting).toEqual([]);
});

test('each difference from shadcn has a reason', async () => {
	const own = rulesIn(await readFile(join(UI, 'differences.css'), 'utf8'));
	expect(own).toEqual(Object.entries(differences).map(([head, { rule }]) => [head, rule]));
});
