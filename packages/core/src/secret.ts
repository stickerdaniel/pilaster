import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import { acceptsNull, present } from './ast.ts';
import { CHECKED } from './checked.ts';
import { refuse } from './declare.ts';
import type { IsAttachment } from './file.ts';

export interface SecretSetup {
	readonly value: Schema.Codec<string>;
	readonly of?: string;
}

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly secret?: SecretSetup | undefined;
		}
	}
}

export const SecretBox = Schema.Struct({ subject: Schema.String, box: Schema.String });
export type SecretBox = typeof SecretBox.Type;

type Fields = Schema.Struct.Fields;

export interface SecretField extends Schema.Struct<(typeof SecretBox)['fields']> {
	readonly Rebuild: SecretField;
	readonly '~admin/Secret': true;
}

export type SecretOf<S> = S extends { readonly fields: infer F }
	? keyof {
			[Field in keyof F as true extends IsAttachment<F[Field], SecretField> ? Field : never]: true;
		}
	: never;

const notBlank = Schema.makeFilter((text: string) => text.trim() !== '', {
	expected: 'more than spaces'
});

export const MARK = 'sealed.';
const LIKE_A_MARK = /^sealed\.[A-Za-z0-9+/_-]{16}$/;
export const isMark = (text: string) => LIKE_A_MARK.test(text);
const noMark = Schema.makeFilter((text: string) => !isMark(text), {
	expected: 'the secret itself. This text only says that one is set'
});

export const Secret = (value: Schema.Codec<string>): SecretField => {
	if (CHECKED && (!SchemaAST.isString(value.ast) || value.ast.encoding))
		refuse(
			'A secret holds one text, as the person typed it. Give Admin.Secret a Schema.String, with its checks'
		);
	return SecretBox.annotate({
		admin: { kind: 'secret' },
		secret: { value: value.check(notBlank, noMark) }
	}) as unknown as SecretField;
};

export const secretIn = (schema: Schema.Constraint | undefined) =>
	schema && present(schema.ast).annotations?.secret;

export const secretsIn = (fields: Fields): readonly string[] =>
	Object.entries(fields).flatMap(([field, schema]) => (secretIn(schema) ? [field] : []));

export const inPlaceOf = (schema: Schema.Constraint, inner: Schema.Constraint) => {
	const held = acceptsNull(schema) ? Schema.NullOr(inner) : inner;
	return SchemaAST.isOptional(schema.ast) ? Schema.optionalKey(held) : held;
};

export const PLAIN_BOX = 'plain.';

export const plainSecret = (of: string, id: string, value: string): SecretBox => ({
	subject: `${of}/${id}`,
	box: `${PLAIN_BOX}${JSON.stringify(value)}`
});
