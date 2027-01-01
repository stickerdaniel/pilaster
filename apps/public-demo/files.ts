import { join } from 'node:path';
import type { HtmlTagDescriptor, Plugin } from 'vite';

const from = (path: string) => join(import.meta.dirname, path);

const SERVER = from('src/worker.ts');
const FIRST = [
	from('src/shop.ts'),
	from('../../packages/ui/src/pages/dashboard-page.ts'),
	from('../../packages/fields/src/looks.ts')
];
const ASKS_FOR_SERVER = "new URL('./worker.ts', import.meta.url)";

interface Imports {
	readonly importedIds: readonly string[];
	readonly dynamicallyImportedIds: readonly string[];
}
type ImportsOf = (id: string) => Imports | null;

const neededBy = (
	starts: readonly string[],
	importsOf: ImportsOf,
	next: (imports: Imports) => readonly string[]
) => {
	const needed = new Set(starts);
	for (const id of needed) {
		const imports = importsOf(id);
		if (imports) for (const one of next(imports)) needed.add(one);
	}
	return needed;
};

const fileOf = (importsOf: ImportsOf) => {
	const server = neededBy([SERVER], importsOf, (imports) => [
		...imports.importedIds,
		...imports.dynamicallyImportedIds
	]);
	const shop = neededBy(FIRST, importsOf, ({ importedIds }) => importedIds);
	return (id: string) =>
		shop.has(id) ? (server.has(id) ? 'shared' : 'shop') : server.has(id) ? 'server' : null;
};

export const fewFiles = (): Plugin => {
	let base = '';
	let worker = '';
	let file: ReturnType<typeof fileOf> | undefined;
	return {
		name: 'few-files',
		apply: 'build',
		enforce: 'pre',
		config: () => ({
			build: {
				chunkSizeWarningLimit: 1200,
				modulePreload: {
					resolveDependencies: (_, needed, { hostId }) =>
						/\/(server|shared)-/.test(hostId) ? [] : needed
				},
				rolldownOptions: {
					output: {
						codeSplitting: {
							includeDependenciesRecursively: false,
							groups: [
								{
									debugName: 'few-files',
									name: (id, context) => (file ??= fileOf((one) => context.getModuleInfo(one)))(id)
								}
							]
						}
					}
				}
			}
		}),
		configResolved: (config) => {
			base = config.base;
		},
		buildStart() {
			file = undefined;
			worker = this.emitFile({ type: 'chunk', id: SERVER });
		},
		transform: {
			filter: { code: ASKS_FOR_SERVER },
			handler: (code) => code.replace(ASKS_FOR_SERVER, `import.meta.ROLLUP_FILE_URL_${worker}`)
		},
		transformIndexHtml: {
			order: 'post',
			handler: (_, { bundle = {}, chunk }) =>
				Object.values(bundle).flatMap((one): readonly HtmlTagDescriptor[] => {
					const href = `${base}${one.fileName}`;
					if (one.type === 'asset')
						return one.fileName.endsWith('.woff2')
							? [
									{
										tag: 'link',
										attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href }
									}
								]
							: [];
					const isFirst =
						['shared', 'shop', 'server'].includes(one.name) ||
						[SERVER, ...FIRST].includes(one.facadeModuleId ?? '');
					return isFirst && one !== chunk
						? [{ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href } }]
						: [];
				})
		}
	};
};
