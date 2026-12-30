import * as Effect from 'effect/Effect';
import type { NoticeOpens } from '#repo/core/internal';
import { newestFirst, newKey, type Audience } from './notice-keys.ts';

export type Opens = NoticeOpens & { readonly unchecked?: true };

export interface SentNotice {
	readonly id: string;
	readonly at: number;
	readonly to: { readonly right: string } | { readonly person: string };
	readonly text: string;
	readonly opens: Opens | null;
	readonly about?: { readonly aggregate: string; readonly record: string };
}

export interface HeldNotice extends Pick<SentNotice, 'at' | 'text' | 'opens'> {
	readonly key: string;
}

export interface Unasked {
	readonly after: string;
	readonly without: readonly string[];
}

interface Asked {
	readonly person: string;
	readonly rights: readonly string[];
	readonly but: Readonly<Record<Audience, Unasked>>;
	readonly take: number;
}

export interface NoticeRows {
	readonly add: (notice: SentNotice) => Effect.Effect<void>;
	readonly newest: (asked: Asked) => Effect.Effect<readonly HeldNotice[]>;
	readonly dropFor: (aggregate: string, records: readonly string[]) => Effect.Effect<void>;
	readonly dropBefore: (at: number) => Effect.Effect<void>;
	readonly forget: (person: string) => Effect.Effect<void>;
}

export const memoryNotices = (): NoticeRows => {
	const held = new Map<string, SentNotice & HeldNotice>();
	const dropWhere = (isDropped: (notice: SentNotice) => boolean) =>
		Effect.sync(() => {
			for (const [id, notice] of held) if (isDropped(notice)) held.delete(id);
		});
	return {
		add: (notice) =>
			Effect.sync(() => {
				if (!held.has(notice.id)) {
					const audience = 'person' in notice.to ? 'person' : 'right';
					held.set(notice.id, { ...notice, key: newKey(audience, notice.at) });
				}
			}),
		newest: ({ person, rights, but, take }) =>
			Effect.sync(() => {
				const newestOf = ({ after, without }: Unasked, isTo: (to: SentNotice['to']) => boolean) => {
					const gone = new Set(without);
					return [...held.values()]
						.filter(({ key, to }) => isTo(to) && key > after && !gone.has(key))
						.sort(newestFirst)
						.slice(0, take);
				};
				return [
					...newestOf(but.person, (to) => 'person' in to && to.person === person),
					...newestOf(but.right, (to) => 'right' in to && rights.includes(to.right))
				].sort(newestFirst);
			}),
		dropFor: (aggregate, records) =>
			dropWhere(({ about }) => about?.aggregate === aggregate && records.includes(about.record)),
		dropBefore: (before) => dropWhere(({ at }) => at < before),
		forget: (person) => dropWhere(({ to }) => 'person' in to && to.person === person)
	};
};
