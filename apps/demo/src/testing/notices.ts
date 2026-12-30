import * as Effect from 'effect/Effect';
import type { Notices, OwnRun, PanelSources } from '#repo/core/internal';
import { deskIn, type Kept } from './house.ts';

type Told = NonNullable<Notices['list']>[number];
export type Sent = Omit<Told, 'isUnread'>;

const COUNTED = 100;

export const noticesIn = (list: Sent[], runs: readonly OwnRun[] = []) => {
	const marks = { read: new Set<string>(), removed: new Set<string>() };
	const taken = new Set<string>();
	const sends: Array<{ readonly as: 'read' | 'removed'; readonly keys: readonly string[] }> = [];
	const server = {
		list,
		sends,
		answers: true,
		takes: true,
		confirms: Effect.void as Effect.Effect<void, { readonly _tag: 'Unknown' }>
	};
	const told = (): readonly Told[] =>
		server.list
			.filter(({ key }) => !marks.removed.has(key))
			.map((notice) => ({ ...notice, isUnread: !marks.read.has(notice.key) }))
			.toSorted((a, b) => b.at - a.at);
	const sourceFor = (person: string, pins: Kept) => {
		const { arrange, pulse } = deskIn(person, pins);
		return {
			arrange,
			pulse: (held) =>
				Effect.gen(function* () {
					if (!server.answers) return yield* Effect.fail({ _tag: 'Unknown' });
					const answer = yield* pulse(held);
					const list = told();
					const unread = list.filter(({ isUnread }) => isUnread).length;
					const notices = { unread: Math.min(unread, COUNTED), ...(held.notices && { list }) };
					return { ...answer, runs, notices };
				}),
			mark: (id, as, keys, commandId) =>
				Effect.suspend(() => {
					if (id !== person || keys.length > 1000) return Effect.fail({ _tag: 'Rejected' });
					if (server.takes && !taken.has(commandId)) {
						taken.add(commandId);
						sends.push({ as, keys });
						for (const key of keys) marks[as].add(key);
					}
					return server.confirms;
				}),
			...(runs.length > 0 && {
				runs: {
					start: () => Effect.void,
					cancel: () => Effect.void,
					answer: () => Effect.fail({ _tag: 'Unknown' }),
					result: () => Effect.succeed(null)
				}
			})
		} satisfies Partial<PanelSources>;
	};
	return { ...{ sourceFor }, server };
};
