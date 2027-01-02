import js from '@eslint/js';
import saasStarter from 'eslint-plugin-saas-starter';
import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

const sources = { files: ['{apps,packages}/*/src/**'] };
const production = {
	...sources,
	allow: ['**/*.test.ts', '**/testing/report-server.ts', 'apps/demo/src/main.ts']
};

const TABLES = {
	regex: '(/(store|guarded-table|index)\\.ts|/source-domain)$',
	importNames: ['openTable', 'RecordStore'],
	allowTypeImports: true,
	message:
		'Ask the reader in reader.ts for rows. It applies the rights and the rules of the person.'
};
const RULES = {
	regex: '/sight\\.ts$',
	importNames: ['rowsFor'],
	message: 'Ask the reader in reader.ts for rows, so that no rule of the person is left out.'
};
const SERVER = {
	regex: '/([^/]+-live|live|reader|server)\\.ts$',
	allowTypeImports: true,
	message: 'Only the server runs this file. The browser loads yours too, so load it with import().'
};
const WHOLE_KIT = {
	message:
		'Name what you need: import { Popover } from "effect/ui/kit". A whole import brings every part of the kit to the browser.'
};
const NAMES_ITS_NEEDS = {
	selector:
		':not(TSTypeParameter) > TSTypeReference:matches([typeName.name="Children"], [typeName.right.name="Children"])[typeArguments.params.length=1]',
	message:
		'Name the services as well: View.Children<Msg, never>. With one argument they are any, and the whole page loses the type of its services.'
};
const SCHEMA_BEFORE_CLASS = {
	selector:
		':matches(ClassDeclaration, ClassExpression) > CallExpression.superClass[callee.property.name=/^(Aggregate|Link)$/] > ObjectExpression > Property[key.name="schema"] > .value ObjectExpression',
	message:
		'Write the schema before the class: const Product = Schema.Struct({ ... }). Inside the class line the types of this record need twice the memory.'
};
const NEEDS_HTTPS = {
	property: 'randomUUID',
	message:
		'A browser has it over https alone. Take uuidV4Unsafe from "effect/crypto/SecureRandom", which works over http too.'
};
const BLOCKED_STORAGE = ['localStorage', 'sessionStorage'].map((name) => ({
	name,
	message:
		'A browser that blocks the data of a site throws here. Ask KeyValueStore, which mount.ts fills.'
}));
const REAL_DAY = {
	name: '@playwright/test',
	importNames: ['test'],
	message:
		'Take test from demo.ts or day.ts, so that the test, its server and its page begin on the same day. A test that needs the day of the machine takes testOnRealDay.'
};
const ONE_ON_MOUNT = {
	create: (context) => ({
		'CallExpression[callee.property.name="onMount"]'(node) {
			let link = node.callee.object;
			while (link) {
				if (link.type === 'CallExpression' && link.callee.property?.name === 'onMount')
					return context.report({
						node: node.callee.property,
						message:
							'An element takes one onMount. The second one passes the types and throws in the browser, so do both in one Mount.'
					});
				link = link.callee ?? link.object;
			}
		}
	})
};
const guarded = (files, ...patterns) => ({
	files: files.map((file) => `packages/source-domain/src/${file}.ts`),
	rules: { '@typescript-eslint/no-restricted-imports': ['error', { patterns }] }
});

export default defineConfig(
	{ ignores: ['**/scratch/**', '**/dist/**', '**/.alchemy/**'] },
	js.configs.recommended,
	ts.configs.recommended,
	{
		plugins: { local: saasStarter, view: { rules: { 'one-on-mount': ONE_ON_MOUNT } } },
		rules: {
			'no-restricted-syntax': [
				'error',
				...[
					'ImportDeclaration[source.value="effect/ui/kit"] > ImportNamespaceSpecifier',
					'ImportExpression[source.value="effect/ui/kit"]',
					'ExportAllDeclaration[source.value="effect/ui/kit"]'
				].map((selector) => ({ ...WHOLE_KIT, selector })),
				NAMES_ITS_NEEDS,
				SCHEMA_BEFORE_CLASS
			],
			'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
			'@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],
			'view/one-on-mount': 'error',
			'local/no-literal-control-char': 'error',
			'local/effect-subpath-import': ['error', sources],
			'local/effect-run-boundary': [
				'error',
				{
					...sources,
					allow: [
						...production.allow,
						'packages/ui/src/action/block-leaving.ts',
						'packages/ui/src/resource/presence.ts'
					]
				}
			],
			'local/effect-no-raw-timers': [
				'error',
				{ ...production, allow: [...production.allow, 'apps/public-demo/src/tasks.ts'] }
			],
			'local/effect-no-promise-race': ['error', sources],
			'local/effect-tagged-errors': ['error', sources],
			'local/effect-no-try-in-gen': ['error', sources],
			'local/effect-no-manual-retry': ['error', sources],
			'local/effect-leaf-imports': [
				'error',
				{ files: ['packages/core/src/**'], allow: ['**/*.test.ts', '**/checked.ts'] }
			]
		}
	},
	{
		files: ['packages/{components,core,fields,ui}/src/**', 'packages/source-domain/src/connect.ts'],
		rules: { 'no-restricted-properties': ['error', NEEDS_HTTPS] }
	},
	{
		files: ['packages/*/src/**'],
		ignores: ['packages/ui/src/mount.ts'],
		rules: {
			'no-restricted-globals': ['error', ...BLOCKED_STORAGE]
		}
	},
	{
		...guarded(['**/*'], TABLES, RULES, SERVER),
		ignores: ['**/*.test.ts', '**/testing/**', '**/reader.ts']
	},
	guarded(['index', 'postgres', 'guarded-table'], RULES, SERVER),
	guarded(['references'], TABLES, SERVER),
	guarded(['import-looks'], TABLES),
	guarded(['live', '*-live', 'server'], TABLES, RULES),
	{
		files: ['apps/demo/e2e/**'],
		ignores: ['apps/demo/e2e/day.ts'],
		rules: { '@typescript-eslint/no-restricted-imports': ['error', { paths: [REAL_DAY] }] }
	}
);
