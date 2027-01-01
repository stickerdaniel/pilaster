import * as Domain from '@alchemy.run/domain';
import type { CommandIdReused, PayloadFields, SuccessFields } from '@alchemy.run/domain/Command';
import type { List } from '@alchemy.run/domain/Middleware';
import type { ConsistencyTimeout } from '@alchemy.run/domain/View';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type * as Rpc from 'effect/rpc/Rpc';
import type * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import type * as Schema from 'effect/Schema';
import type * as SchemaIssue from 'effect/SchemaIssue';

type Fields = Schema.Struct.Fields;
type Tagged<Tag extends string, F extends Fields> = Schema.Struct.Type<F> & { readonly _tag: Tag };
type Given<F extends Fields> = Schema.Struct.MakeIn<F>;

export type Common = Omit<
	Domain.Event.Any,
	| 'kind'
	| 'tag'
	| 'Type'
	| 'Encoded'
	| 'make'
	| 'makeOption'
	| 'makeEffect'
	| 'DecodingServices'
	| 'EncodingServices'
	| '~type.make.in'
	| '~type.make'
>;

interface Generated<Tag extends string, F extends Fields> extends Common {
	new (input: Given<F>, options?: Schema.MakeOptions): Tagged<Tag, F>;
	make(input: Given<F>, options?: Schema.MakeOptions): Tagged<Tag, F>;
	makeOption(input: Given<F>, options?: Schema.MakeOptions): Option.Option<Tagged<Tag, F>>;
	makeEffect(
		input: Given<F>,
		options?: Schema.MakeOptions
	): Effect.Effect<Tagged<Tag, F>, SchemaIssue.Issue>;
	readonly identifier: string;
	readonly tag: Tag;
	readonly fields: { readonly _tag: Schema.tag<Tag> } & F;
	readonly Type: Tagged<Tag, F>;
	readonly Encoded: Schema.Struct.Encoded<F> & { readonly _tag: Tag };
	readonly DecodingServices: Schema.Struct.DecodingServices<F>;
	readonly EncodingServices: Schema.Struct.EncodingServices<F>;
	readonly '~type.make.in': Given<F>;
	readonly '~type.make': Tagged<Tag, F>;
}

type Guards<Ms extends List> = number extends Ms['length'] ? never : Ms[number];
type Needed<Ms extends List, Left = never> = Ms extends readonly [
	...infer Outer extends List,
	infer Inner extends RpcMiddleware.AnyService
]
	? Needed<Outer, RpcMiddleware.ApplyServices<Inner['Identifier'], Left>>
	: Left;

export interface GeneratedEvent<Tag extends string, F extends Fields> extends Generated<Tag, F> {
	readonly kind: 'Event';
}

export interface GeneratedCommand<
	Tag extends string,
	F extends Fields,
	Events extends readonly Domain.Event.Any[],
	Rejects extends readonly Domain.Rejection.Any[],
	Reply extends Schema.Top | undefined,
	Ms extends List
> extends Generated<Tag, F> {
	readonly kind: 'Command';
	readonly events: Events;
	readonly rejects: Rejects;
	readonly reply: Reply;
	readonly middleware: Ms;
	readonly rpc: Rpc.Rpc<
		Tag,
		Schema.Struct<PayloadFields<F>>,
		Schema.Struct<SuccessFields<Reply>>,
		Schema.Union<[...Rejects, typeof ConsistencyTimeout, typeof CommandIdReused]>,
		Guards<Ms>,
		Needed<Ms>
	>;
}

export const eventOf = Domain.Event as unknown as <
	const Tag extends string,
	const F extends Fields
>(
	tag: Tag,
	fields: F
) => GeneratedEvent<Tag, F>;
