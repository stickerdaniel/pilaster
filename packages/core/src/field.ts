import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';
import type { Kind } from './kind.ts';
import type { RecordSchema } from './record.ts';

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly admin?: { readonly kind?: Kind; readonly relation?: () => RecordSchema } | undefined;
		}
	}
}

export interface Field {
	readonly id: string;
	readonly title: string;
	readonly kind: Kind;
	readonly optional: boolean;
	readonly relation: RecordSchema | undefined;
	readonly choices: readonly string[];
	readonly schema: Schema.Constraint;
}

class KindUnknown extends Schema.TaggedError<KindUnknown>()('KindUnknown', {
	field: Schema.String
}) {
	override get message() {
		return `The schema of ${this.field} does not say how to show it. Annotate it with admin: { kind }.`;
	}
}

const isEmpty = (ast: SchemaAST.AST) => SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast);

const present = (ast: SchemaAST.AST): SchemaAST.AST => {
	if (!SchemaAST.isUnion(ast)) return ast;
	const [only, ...others] = ast.types.filter((type) => !isEmpty(type));
	return only && others.length === 0 ? present(only) : ast;
};

const annotationsOf = ({ ast }: Schema.Constraint) =>
	[ast, present(ast)].flatMap((node) => [
		...(node.checks ?? []).map(({ annotations }) => annotations).reverse(),
		node.annotations,
		node.context?.annotations
	]);

const literalsOf = (ast: SchemaAST.AST): readonly string[] =>
	SchemaAST.isUnion(ast)
		? ast.types.flatMap(literalsOf)
		: SchemaAST.isLiteral(ast)
			? [String(ast.literal)]
			: [];

const kindOf = (ast: SchemaAST.AST): Kind | undefined => {
	if (SchemaAST.isString(ast)) return 'text';
	if (SchemaAST.isNumber(ast)) return 'number';
	if (SchemaAST.isBoolean(ast)) return 'boolean';
	const isChoice =
		SchemaAST.isLiteral(ast) || (SchemaAST.isUnion(ast) && ast.types.every(SchemaAST.isLiteral));
	return isChoice ? 'choice' : undefined;
};

export const wordsOf = (name: string) => {
	const words = name.replace(/(?<=[a-z\d])(?=[A-Z])/g, ' ').toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
};

const TYPED: readonly Kind[] = ['text', 'longText', 'markdown', 'code', 'address', 'email', 'slug'];

export const fieldOf = (id: string, ...schemas: readonly Schema.Constraint[]): Field => {
	const annotations = schemas.flatMap(annotationsOf);
	const relation = annotations.find((found) => found?.admin?.relation)?.admin?.relation?.();
	const [title] = annotations.flatMap((found) =>
		typeof found?.title === 'string' ? [found.title] : []
	);
	const [schema] = schemas;
	const kind =
		annotations.find((found) => found?.admin?.kind)?.admin?.kind ??
		(relation ? 'relation' : schema && kindOf(present(schema.ast)));
	if (!schema || !kind) throw new KindUnknown({ field: id });
	const accepts = Schema.is(Schema.toType(schema));
	return {
		id,
		title: title ?? wordsOf(relation ? id.replace(/Id$/, '') : id),
		kind,
		optional: accepts(null) || accepts(undefined) || (TYPED.includes(kind) && accepts('')),
		relation,
		choices: literalsOf(present(schema.ast)),
		schema
	};
};
