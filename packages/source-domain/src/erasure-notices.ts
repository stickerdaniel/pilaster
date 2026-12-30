import * as Effect from 'effect/Effect';
import type { ErasureStep } from './erasure-steps.ts';
import { openNoticeRows } from './store.ts';

export const removeNotices: ErasureStep = ({ origin: { aggregate } }) =>
	Effect.map(openNoticeRows, (rows) => (id) => rows.dropFor(aggregate.aggregateName, id));
