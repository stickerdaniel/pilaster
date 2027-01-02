import * as Domain from '@alchemy.run/domain';
import type { ReplySchema } from '@alchemy.run/domain/Command';
import type * as Rpc from 'effect/rpc/Rpc';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';
import * as SchemaTransformation from 'effect/SchemaTransformation';
import * as Struct from 'effect/Struct';
import { CHECKED, type Command } from '#repo/core/internal';
import type { GeneratedCommand } from './generated.ts';
import { secretsCheck, withoutSealed } from './secrets.ts';

type Fields = Schema.Struct.Fields;
type Payload = Schema.Struct<{ readonly input: Schema.Struct<Fields> }>;
type Served = Rpc.Rpc<string, Payload>;
type Call = (new (...given: readonly unknown[]) => object) & { readonly rpc: Served };

export const onlyThese = <F extends Fields>(fields: F) => {
	const other = Schema.String.check(Schema.makeFilter((name) => !Object.hasOwn(fields, name)));
	return Schema.StructWithRest(Schema.Struct(fields), [
		Schema.Record(other, Schema.Never)
	]) as unknown as Schema.Codec<Schema.Struct<F>['Type'], Schema.Struct<F>['Encoded']>;
};

export const isOfImport = (id: string) => id.startsWith('import-');

export const notOfImport = (what: string) =>
	Schema.makeFilter(
		(id: string) =>
			!isOfImport(id) || `${what} that begins with import- belongs to an import. Give another one`
	);

const CallerId = Schema.optional(Schema.String.check(notOfImport('A command id')));

const sentenceOf = SchemaIssue.makeFormatterDefault();

const explaining = (payload: Payload) =>
	class extends payload {
		static override make(...given: Parameters<Payload['make']>) {
			try {
				return payload.make(...given);
			} catch (failure) {
				const issue = failure instanceof Error ? failure.cause : undefined;
				throw SchemaIssue.isIssue(issue) ? new Error(sentenceOf(issue)) : failure;
			}
		}
	};

const instances = new WeakMap<object, object>();
export const commandWith = (input: object) => instances.get(input) ?? input;

const strict = (call: unknown, takes?: Command, inner: Fields = {}) => {
	const Declared = call as Call;
	let served: Served | undefined;
	const refusing = () => {
		const { input, ...rest } = Declared.rpc.payloadSchema.fields;
		const fitting = CHECKED && takes && secretsCheck(takes);
		const only = onlyThese(Struct.omit(input.fields, Object.keys(inner)));
		const payload = Schema.Struct({
			...rest,
			...('commandId' in rest && { commandId: CallerId }),
			input: fitting ? only.check(fitting as never) : only
		});
		return Declared.rpc.setPayload(explaining(payload as unknown as Payload)) as unknown as Served;
	};
	return class extends Declared {
		constructor(...given: readonly unknown[]) {
			super(...given);
			if (given[0] instanceof Object) instances.set(given[0], this);
		}
		static override get rpc() {
			return (served ??= refusing());
		}
	};
};

export const StrictQuery = ((...given: Parameters<typeof Domain.Query>) =>
	strict(Domain.Query(...given))) as unknown as typeof Domain.Query;

export const StrictCommand = ((
	tag: string,
	{ input, ...options }: { readonly input?: Fields },
	annotations?: object,
	inner: Fields = {}
) => {
	const command = Domain.Command(tag, { ...options, input: { ...input, ...inner } }, annotations);
	return Object.defineProperty(strict(command, command as unknown as Command, inner), 'fields', {
		value: Struct.omit(command.fields, Object.keys(inner) as never[])
	});
}) as unknown as <
	const Tag extends string,
	const F extends Fields = Record<never, never>,
	const Ms extends Domain.Command.Any['middleware'] = readonly [],
	const Events extends readonly Domain.Event.Any[] = readonly [],
	const Rejects extends readonly Domain.Rejection.Any[] = readonly [],
	const Reply extends Fields | undefined = undefined
>(
	tag: Tag,
	options: {
		readonly input?: F;
		readonly middleware?: Ms;
		readonly events?: Events;
		readonly rejects?: Rejects;
		readonly reply?: Reply;
	},
	annotations?: { readonly description?: string },
	inner?: Fields
) => GeneratedCommand<Tag, F, Events, Rejects, ReplySchema<Reply>, Ms>;

export const checkSecretsOf = (name: string, command: unknown) => {
	const Declared = command as Call;
	const fitting = secretsCheck(Declared as unknown as Command, name);
	if (!fitting) return;
	const { rpc } = Declared;
	const { input, ...rest } = rpc.payloadSchema.fields;
	const payload = Schema.Struct({ ...rest, input: input.check(fitting as never) });
	const served = rpc.setPayload(explaining(payload as unknown as Payload));
	Object.defineProperty(Declared, 'rpc', { configurable: true, get: () => served });
};

interface RowsInput {
	readonly rows: ReadonlyArray<{ readonly values: { readonly [field in string]: Schema.Json } }>;
}

export const takingNewSecrets = <C>(call: C): C => {
	const Declared = call as unknown as Call;
	let served: Served | undefined;
	const emptying = () => {
		const { input, ...rest } = Declared.rpc.payloadSchema.fields;
		const given = input as unknown as Schema.Codec<RowsInput>;
		const payload = Schema.Struct({
			...rest,
			input: given.pipe(
				Schema.decodeTo(
					Schema.toType(given),
					SchemaTransformation.transform({
						decode: (sent: RowsInput): RowsInput => ({
							...sent,
							rows: sent.rows.map((row) => ({ ...row, values: withoutSealed(row.values) }))
						}),
						encode: (sent: RowsInput) => sent
					})
				)
			)
		});
		return Declared.rpc.setPayload(explaining(payload as unknown as Payload)) as unknown as Served;
	};
	return class extends Declared {
		static override get rpc() {
			return (served ??= emptying());
		}
	} as unknown as C;
};

interface Commit {
	readonly stream: string;
	readonly version: number;
	readonly sig?: string | undefined;
}
interface Receipt extends Commit {
	readonly commits: readonly Commit[];
}

export const toldWithout = (aggregateName: string, rpc: Served): Served => {
	const receipt = rpc.successSchema as unknown as Schema.Codec<Receipt>;
	const isTold = ({ stream }: Commit) => !stream.startsWith(`${aggregateName}/`);
	return rpc.setSuccess(
		receipt.pipe(
			Schema.decodeTo(
				Schema.toType(receipt),
				SchemaTransformation.transform({
					decode: (told: Receipt) => told,
					encode: (whole: Receipt): Receipt => {
						const commits = whole.commits.filter(isTold);
						return { ...whole, ...(commits[0] ?? whole), commits };
					}
				})
			)
		)
	) as unknown as Served;
};

export const withoutCommitsOf = <C>(aggregateName: string, command: C): C => {
	const Declared = command as unknown as Call;
	let served: Served | undefined;
	return class extends Declared {
		static override get rpc() {
			return (served ??= toldWithout(aggregateName, Declared.rpc));
		}
	} as unknown as C;
};
