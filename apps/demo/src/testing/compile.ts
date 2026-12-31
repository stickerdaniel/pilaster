import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SOURCES = path.join(ROOT, 'src');

const { config } = ts.readConfigFile(path.join(ROOT, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, ROOT);

export const compile = (sources: Readonly<Record<string, string>>) => {
	const files = new Map(
		Object.entries(sources).map(([name, text]) => [path.join(SOURCES, `${name}.ts`), text])
	);
	const host = ts.createCompilerHost(options);
	const { fileExists, readFile, getSourceFile } = host;
	host.fileExists = (file) => files.has(file) || fileExists(file);
	host.readFile = (file) => files.get(file) ?? readFile(file);
	host.getSourceFile = (file, language, ...rest) => {
		const text = files.get(file);
		return text === undefined
			? getSourceFile(file, language, ...rest)
			: ts.createSourceFile(file, text, language);
	};
	const program = ts.createProgram([...files.keys()], options, host);
	return new Map(
		[...files].map(([file, text]) => [
			path.basename(file, '.ts'),
			program
				.getSemanticDiagnostics(program.getSourceFile(file))
				.map(({ start = 0, messageText }) => ({
					line: text.slice(0, start).split('\n').length,
					message: ts.flattenDiagnosticMessageText(messageText, '\n')
				}))
		])
	);
};

export const offered = (text: string) => {
	const file = path.join(SOURCES, 'offered.ts');
	const place = text.indexOf('|');
	const source = text.slice(0, place) + text.slice(place + 1);
	const service = ts.createLanguageService({
		readFile: ts.sys.readFile,
		directoryExists: ts.sys.directoryExists,
		getDirectories: ts.sys.getDirectories,
		...(ts.sys.realpath && { realpath: ts.sys.realpath }),
		getCompilationSettings: () => options,
		getCurrentDirectory: () => ROOT,
		getDefaultLibFileName: ts.getDefaultLibFilePath,
		getScriptFileNames: () => [file],
		getScriptVersion: () => '0',
		getScriptSnapshot: (name) => {
			const held = name === file ? source : ts.sys.readFile(name);
			return held === undefined ? undefined : ts.ScriptSnapshot.fromString(held);
		},
		fileExists: (name) => name === file || ts.sys.fileExists(name)
	});
	return service.getCompletionsAtPosition(file, place, {})?.entries.map(({ name }) => name);
};
