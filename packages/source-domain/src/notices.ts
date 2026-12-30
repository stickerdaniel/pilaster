import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { Right } from '#repo/core/internal';

type Opened = 'id' | 'lens' | 'page';
type Only<Name extends Opened> = { readonly [N in Name]: string } & {
	readonly [N in Exclude<Opened, Name>]?: never;
};

export interface Notice {
	readonly id: string;
	readonly to: Right | { readonly person: string };
	readonly text: string;
	readonly opens?:
		| (Only<'id'> & { readonly resourceName: string; readonly unchecked?: true })
		| (Only<'lens'> & { readonly resourceName: string })
		| Only<'page'>;
}

export class Notices extends Context.Service<
	Notices,
	{ readonly send: (notice: Notice) => Effect.Effect<void> }
>()('source-domain/Notices') {}

export class PilasterOldNotices extends Domain.Saga('PilasterOldNotices', {
	key: Schema.String
}) {}
