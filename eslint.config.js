import js from '@eslint/js';
import saasStarter from 'eslint-plugin-saas-starter';
import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

const sources = { files: ['{apps,packages}/*/src/**'] };
const production = { ...sources, allow: ['**/*.test.ts', 'apps/demo/src/main.ts'] };

export default defineConfig(
	{ ignores: ['**/scratch/**', '**/dist/**', '**/.alchemy/**'] },
	js.configs.recommended,
	ts.configs.recommended,
	{
		plugins: { local: saasStarter },
		rules: {
			'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
			'@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],
			'local/no-literal-control-char': 'error',
			'local/effect-subpath-import': ['error', sources],
			'local/effect-run-boundary': [
				'error',
				{ ...sources, allow: [...production.allow, 'packages/ui/src/action/block-leaving.ts'] }
			],
			'local/effect-no-raw-timers': ['error', production],
			'local/effect-no-promise-race': ['error', sources],
			'local/effect-tagged-errors': ['error', sources],
			'local/effect-no-try-in-gen': ['error', sources],
			'local/effect-no-manual-retry': ['error', sources],
			'local/effect-leaf-imports': [
				'error',
				{ files: ['packages/core/src/**'], allow: ['**/*.test.ts'] }
			]
		}
	}
);
