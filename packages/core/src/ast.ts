import * as Schema from 'effect/Schema';
import * as SchemaAST from 'effect/SchemaAST';

export const isEmpty = (ast: SchemaAST.AST) => SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast);

export const hasDefault = (schema: Schema.Constraint) =>
	SchemaAST.isOptional(Schema.toEncoded(schema).ast) && !SchemaAST.isOptional(schema.ast);

export const present = (ast: SchemaAST.AST): SchemaAST.AST => {
	if (!SchemaAST.isUnion(ast)) return ast;
	const [only, ...others] = ast.types.filter((type) => !isEmpty(type));
	return only && others.length === 0 ? present(only) : ast;
};
