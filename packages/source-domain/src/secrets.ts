import type { VaultError } from '@alchemy.run/domain/VaultError';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
	hasDefault,
	initialOf,
	inPlaceOf,
	inputValuesOf,
	plainSecret,
	PRODUCT_NAME,
	secretIn,
	secretInputsOf,
	SecretBox,
	secretsIn,
	type Command
} from '#repo/core/internal';
import type { AnyRecord } from './sight.ts';

type Fields = Schema.Struct.Fields;

export class SecretKeys extends Context.Service<
	SecretKeys,
	{
		readonly closed: Effect.Effect<boolean>;
		readonly among: (subjects: readonly string[]) => Effect.Effect<readonly string[], VaultError>;
	}
>()(`${PRODUCT_NAME}/SecretKeys`) {}

export const secretKeysOf = ({ fields }: { readonly fields: Fields }) =>
	secretsIn(fields).length > 0
		? (SecretKeys as unknown as Effect.Effect<SecretKeys['Service']>)
		: Effect.succeed(undefined);

const isBox = Schema.is(SecretBox);

const [PLAIN] = plainSecret('', '', '').box.split('""') as [string];
const SEALED = /^v\d+$/;
const MARK = 'sealed.';

const markOf = (value: unknown) => {
	if (value === null || value === undefined) return value;
	if (!isBox(value)) return '';
	const [version = '', mark = ''] = value.box.split('.');
	return SEALED.test(version) ? MARK + mark : '';
};
const keptMark = (value: unknown) =>
	value === null || value === undefined || String(value).startsWith(MARK) ? value : '';

const eachSecret = (change: (value: unknown) => unknown) => (fields: Fields) => {
	const secrets = secretsIn(fields);
	return <R extends AnyRecord | null>(record: R): R =>
		record === null || secrets.length === 0
			? record
			: {
					...record,
					...Object.fromEntries(
						secrets.flatMap((field) => (field in record ? [[field, change(record[field])]] : []))
					)
				};
};
export const markedBy = eachSecret(markOf);
export const onlyMarks = eachSecret(keptMark);

const withSecrets = (
	fields: Fields,
	of: string,
	inner: (value: Schema.Codec<string>) => Schema.Top
): Fields =>
	Object.fromEntries(
		Object.entries(fields).map(([field, schema]) => {
			const secret = secretIn(schema);
			if (!secret) return [field, schema];
			const { ast } = schema;
			const [held] = [ast, ...('types' in ast ? ast.types : [])].flatMap(({ annotations }) =>
				annotations?.secret ? [annotations] : []
			);
			const named = inPlaceOf(
				schema,
				inner(secret.value).annotate({
					...held,
					...ast.annotations,
					...ast.context?.annotations,
					secret: { ...secret, of }
				})
			);
			return [
				field,
				hasDefault(schema)
					? (named as Schema.Codec<unknown>).pipe(
							Schema.withDecodingDefaultKey(Effect.succeed(null))
						)
					: named
			];
		})
	);

export const ofAggregate = (fields: Fields, of: string) => withSecrets(fields, of, () => SecretBox);

export const withTexts = (fields: Fields, of: string) => withSecrets(fields, of, (value) => value);

export const withMarks = (fields: Fields, of: string) =>
	withSecrets(fields, of, () => Schema.String);

export const secretMistake = (schema: Schema.Constraint) =>
	secretIn(schema) && hasDefault(schema) && initialOf(schema) !== null
		? 'holds a secret and has a default, which would be the same for every record and stand in the code. Use Schema.NullOr with null as the default'
		: undefined;

const fits = (inner: Schema.Codec<string>, json: string) => {
	try {
		return Option.isSome(Schema.decodeUnknownOption(Schema.fromJsonString(inner))(json));
	} catch {
		return false;
	}
};

const mistakeOf = (
	field: string,
	value: unknown,
	inner: Schema.Codec<string>,
	subject: string | undefined
) => {
	if (!isBox(value) || !value.box.startsWith(PLAIN))
		return `${field} takes a new value, as { subject, box } with ${PLAIN} and the text as JSON in box`;
	if (subject !== undefined && value.subject !== subject)
		return `${field} belongs to the record beside it, so its subject is the name of the aggregate, a slash and the id`;
	return fits(inner, value.box.slice(PLAIN.length))
		? undefined
		: `${field} holds a value that its schema refuses`;
};

export const secretsCheck = (command: Command, name?: string) => {
	const taken = new Map(secretInputsOf(command));
	if (taken.size === 0) return undefined;
	return Schema.makeFilter<{ readonly id?: unknown }>((input) => {
		const [mistake] = inputValuesOf(command, input).flatMap(([field, value]) => {
			const secret = value == null ? undefined : taken.get(field);
			const of = secret?.of ?? name;
			const subject = of === undefined ? undefined : `${of}/${String(input.id)}`;
			return (secret && mistakeOf(field, value, secret.value, subject)) ?? [];
		});
		return mistake ?? true;
	});
};
