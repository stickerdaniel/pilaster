import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import { hasDefault, present } from './ast.ts';
import { refuse, type Mistake } from './declare.ts';

export interface Language {
	readonly code: string;
	readonly name: string;
}

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly languages?: readonly Language[] | undefined;
		}
	}
}

export interface InLanguages<Texts extends Schema.Struct.Fields> extends Schema.Struct<Texts> {
	readonly Rebuild: InLanguages<Texts>;
	readonly '~admin/InLanguages': Extract<keyof Texts, string>;
}

export type TextsOf<Field> =
	Field extends InLanguages<infer Texts>
		? Texts
		: Field extends { readonly schema: infer Inner } | { readonly to: infer Inner }
			? TextsOf<Inner>
			: never;

type AnyText = Schema.Constraint & { readonly Type: string };

const unknownMistake = <Code extends string, Known extends string>(code: Code, known: Known) =>
	`The admin has no language ${code}. It has ${known}` as const;

type EachKnown<Own, Code extends string> = {
	readonly [C in Exclude<keyof Own, Code>]: Mistake<
		ReturnType<typeof unknownMistake<C & string, Code>>
	>;
};

const isMissable = (text: Schema.Constraint) => Schema.is(Schema.toType(text))('');

const orMissing = (text: Schema.Constraint) =>
	isMissable(text) && !hasDefault(text)
		? (text as Schema.Codec<string>).pipe(Schema.withDecodingDefaultKey(Effect.succeed('')))
		: text;

export const Languages = <const Names extends Readonly<Record<string, string>>>(names: Names) => {
	type Code = Extract<keyof Names, string>;
	const languages: readonly Language[] = Object.entries(names).map(([code, name]) => ({
		code,
		name
	}));
	const text = <
		S extends AnyText,
		const Own extends { readonly [C in Code]?: AnyText } & {
			readonly [code in string]?: AnyText;
		} = Record<never, never>
	>(
		text: S,
		own?: Own & EachKnown<Own, Code>
	) => {
		if (!isMissable(text) && !hasDefault(text))
			refuse(
				'A text that every language needs would lock the old records as soon as the admin gets another language. Name each language that needs one, such as Languages.text(Title, { en: NeededTitle })'
			);
		const each: { readonly [code in string]?: AnyText } = own ?? {};
		const unknown = Object.keys(each).find((code) => !(code in names));
		if (unknown) refuse(unknownMistake(unknown, Object.keys(names).join(', ')));
		return Schema.Struct(
			Object.fromEntries(languages.map(({ code }) => [code, orMissing(each[code] ?? text)]))
		).annotate({ languages }) as unknown as InLanguages<{
			readonly [C in Code]: C extends keyof Own ? Extract<Own[C], AnyText> : S;
		}>;
	};
	return { text };
};

export const languagesOf = ({ ast }: Schema.Constraint) => present(ast).annotations?.languages;

const textsIn = memoize((schema: Schema.Constraint) => {
	const ast = present(schema.ast);
	const languages = languagesOf(schema) ?? [];
	return SchemaAST.isObjects(ast)
		? ast.propertySignatures.flatMap(({ name: code, type }) => {
				const language = languages.find((language) => language.code === code);
				return language ? [{ ...language, schema: Schema.make(type) }] : [];
			})
		: [];
});

type Values = Readonly<Record<string, unknown>>;

const isValues = (value: unknown): value is Values => typeof value === 'object' && value !== null;

const valuesIn = (value: unknown): Values => (isValues(value) ? value : {});

export const textsOf = (schema: Schema.Constraint | undefined) => (schema ? textsIn(schema) : []);

const isMissing = (text: unknown) => String(text ?? '').trim() === '';

const markOf = ({ name }: Language) => `(${name})`;

export const shownIn = (languages: readonly Language[], value: unknown) => {
	const texts = valuesIn(value);
	const language = languages.find(({ code }) => !isMissing(texts[code]));
	const mark = language && language !== languages[0] ? markOf(language) : undefined;
	return language && { language, mark, text: String(texts[language.code]) };
};

export const withMark = (text: string, mark: string | undefined) =>
	mark === undefined ? text : `${text} ${mark}`;

export const labelIn = (languages: readonly Language[], value: unknown) => {
	const shown = shownIn(languages, value);
	return shown ? withMark(shown.text, shown.mark) : '';
};

export const languageOf = (languages: readonly Language[], label: string) =>
	languages.slice(1).find((language) => label.endsWith(` ${markOf(language)}`)) ?? languages[0];

export const inLanguage = (name: string, language: Language | undefined) =>
	language ? `${name} in ${language.name}` : name;

export const pathOf = (field: string, code: string) => `${field}.${code}`;

export const pathsOf = (field: string, schema: Schema.Constraint | undefined) => {
	const texts = textsOf(schema);
	return texts.length === 0 ? [field] : texts.map(({ code }) => pathOf(field, code));
};

export const pathsAt = (
	fields: Schema.Struct.Fields,
	[field = '', code = '']: readonly string[]
): readonly string[] => {
	if (!Object.hasOwn(fields, field)) return [];
	const paths = pathsOf(field, fields[field]);
	const path = pathOf(field, code);
	return paths.includes(path) ? [path] : paths;
};

export const ownerOf = (fields: Schema.Struct.Fields, path: string) =>
	Object.keys(fields).find((field) => pathsOf(field, fields[field]).includes(path)) ?? path;

export const spread = (fields: Schema.Struct.Fields, values: object): Values =>
	Object.fromEntries(
		Object.entries(values).flatMap(([field, value]) => {
			const texts = textsOf(fields[field]);
			const found = valuesIn(value);
			return texts.length === 0
				? [[field, value]]
				: texts.flatMap(({ code }) =>
						code in found ? [[pathOf(field, code), found[code]] as const] : []
					);
		})
	);

export const gathered = (fields: Schema.Struct.Fields, flat: Values): Values => {
	const pick = (keys: readonly string[], pathOf: (key: string) => string) =>
		keys.flatMap((key) => (pathOf(key) in flat ? [[key, flat[pathOf(key)]] as const] : []));
	return Object.fromEntries(
		Object.entries(fields).flatMap(([field, schema]) => {
			const codes = textsOf(schema).map(({ code }) => code);
			if (codes.length === 0) return pick([field], (key) => key);
			const found = pick(codes, (code) => pathOf(field, code));
			return found.length > 0 ? [[field, Object.fromEntries(found)] as const] : [];
		})
	);
};

export const mergedInto = (fields: Schema.Struct.Fields, stored: Values, changes: object): Values =>
	Object.fromEntries(
		Object.entries(changes).map(([field, value]) => {
			const isPart = textsOf(fields[field]).length > 0 && isValues(value);
			return [field, isPart ? { ...valuesIn(stored[field]), ...value } : value];
		})
	);
