import * as Domain from '@alchemy.run/domain';
import type * as Rpc from 'effect/rpc/Rpc';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';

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

const strict = (call: unknown) => {
	const Declared = call as Call;
	let served: Served | undefined;
	const refusing = () => {
		const { input, ...rest } = Declared.rpc.payloadSchema.fields;
		const payload = Schema.Struct({ ...rest, input: onlyThese(input.fields) });
		return Declared.rpc.setPayload(explaining(payload as unknown as Payload)) as unknown as Served;
	};
	return class extends Declared {
		static override get rpc() {
			return (served ??= refusing());
		}
	};
};

export const StrictQuery = ((...given: Parameters<typeof Domain.Query>) =>
	strict(Domain.Query(...given))) as unknown as typeof Domain.Query;

export const StrictCommand = ((...given: Parameters<typeof Domain.Command>) =>
	strict(Domain.Command(...given))) as unknown as typeof Domain.Command;
