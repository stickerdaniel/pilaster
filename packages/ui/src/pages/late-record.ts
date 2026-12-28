import { Component } from 'effect/ui';
import type { Kit } from './kit.ts';

const load = () => import('./record.ts');

export const lateRecordOf = (kit: Kit) => {
	const { resourceName } = kit.resource;
	return {
		RecordPage: Component.lazy(`${resourceName}Record`, () =>
			load().then(({ recordPageOf }) => recordPageOf(kit))
		),
		Form: Component.lazy(`${resourceName}Form`, () =>
			load().then(({ recordFormOf }) => recordFormOf(kit))
		)
	};
};
export type LateRecord = ReturnType<typeof lateRecordOf>;
