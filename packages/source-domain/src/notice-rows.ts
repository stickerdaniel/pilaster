import * as Effect from 'effect/Effect';
import type { NoticeOpens } from '#repo/core/internal';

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

interface Asked {
	readonly person: string;
	readonly rights: readonly string[];
	readonly after: number;
	readonly take: number;
}

export interface NoticeRows {
	readonly add: (notice: SentNotice) => Effect.Effect<void>;
	readonly newest: (asked: Asked) => Effect.Effect<readonly HeldNotice[]>;
	readonly dropFor: (aggregate: string, record: string) => Effect.Effect<void>;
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
				if (!held.has(notice.id)) held.set(notice.id, { ...notice, key: crypto.randomUUID() });
			}),
		newest: ({ person, rights, after, take }) =>
			Effect.sync(() =>
				[...held.values()]
					.filter(
						({ at, to }) =>
							at > after && ('person' in to ? to.person === person : rights.includes(to.right))
					)
					.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
					.slice(0, take)
			),
		dropFor: (aggregate, record) =>
			dropWhere(({ about }) => about?.aggregate === aggregate && about.record === record),
		dropBefore: (before) => dropWhere(({ at }) => at < before),
		forget: (person) => dropWhere(({ to }) => 'person' in to && to.person === person)
	};
};
