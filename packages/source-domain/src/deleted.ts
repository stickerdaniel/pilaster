import * as DateTime from 'effect/DateTime';
import type { Deletion } from './deletion.ts';
import type { Actor } from './flat.ts';

interface Recorded {
	readonly event: { readonly _tag: string };
	readonly envelope: { readonly at: DateTime.Utc };
}

export const deletionIn = (entries: readonly Recorded[], { Deleted, Erased }: Deletion) => {
	const found = entries.find(({ event }) => event._tag === Deleted.tag);
	if (!found) return undefined;
	const { by } = found.event as unknown as { readonly by: Actor };
	const at = DateTime.toEpochMillis(found.envelope.at);
	const end = entries.find(({ event }) => event._tag === Erased.tag);
	return {
		by,
		at,
		progress: end
			? { state: 'finished' as const, at: DateTime.toEpochMillis(end.envelope.at) }
			: { state: 'running' as const, at }
	};
};
