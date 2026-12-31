import * as Schema from 'effect/Schema';
import type { RecordSchema } from './record.ts';

const timeOf = (title: string) =>
	Schema.optionalKey(Schema.Int.annotate({ title, admin: { kind: 'dateTime', as: 'ago' } }));

export const TIMES = { createdAt: timeOf('Created'), changedAt: timeOf('Updated') };
export type Times = typeof TIMES;

export const keepsTimes = ({ fields }: RecordSchema) => fields['createdAt'] === TIMES.createdAt;
