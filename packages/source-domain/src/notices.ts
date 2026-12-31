import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { OpenedPlace, OpenedRecord, Right } from '#repo/core/internal';

export interface Notice {
	readonly id: string;
	readonly to: Right | { readonly person: string };
	readonly text: string;
	readonly opens?: OpenedPlace | (OpenedRecord & { readonly unchecked?: true });
}

export class Notices extends Context.Service<
	Notices,
	{ readonly send: (notice: Notice) => Effect.Effect<void> }
>()('source-domain/Notices') {}

export class PilasterOldNotices extends Domain.Saga('PilasterOldNotices', {
	key: Schema.String
}) {}
