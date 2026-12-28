import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { Records } from '../records.ts';
import { PartRecord } from './part.ts';

export class NewParts extends Domain.Policy('NewParts', {
	from: PartRecord,
	on: [PartRecord.Created]
}) {}

export const NewPartsLive = NewParts.toLayer(
	Effect.succeed(({ event, envelope }) =>
		Records.isImport(envelope) ? Effect.void : Effect.logInfo(`New part: ${event.record.name}`)
	)
);
