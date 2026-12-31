import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Struct from 'effect/Struct';
import type { AnyResource, SavedView, TeamChange, Viewer } from '#repo/core/internal';
import { MOST_VIEWS } from './desk.ts';
import type { Actor } from './flat.ts';
import type { Reading } from './here-live.ts';
import type { Holds } from './named.ts';
import { orLeftOut } from './pulse-part.ts';
import { FieldUnseen } from './refusals.ts';
import { openList, seenIn, sharedList, toldTo } from './team-told.ts';
import {
	isAt,
	PANEL,
	PilasterMayNotShare,
	PilasterTeamArranged,
	PilasterTeamFull,
	PilasterViewChanged,
	PilasterViewClosed,
	type Team
} from './team.ts';

interface Read {
	readonly state: Team;
	readonly record: (event: object) => object;
}

const unseenIn = (list: AnyResource, viewer: Viewer, view: SavedView) => {
	const { view: seen } = seenIn(list, viewer, view);
	if (view.search.trim() !== '' && seen.search === '') return 'search';
	return (
		Object.keys(view.filters).find((field) => !Object.hasOwn(seen.filters, field)) ??
		(view.sort && !seen.sort ? view.sort.by : undefined) ??
		view.columns?.find((column) => !seen.columns?.includes(column))
	);
};

export const sharingWith =
	(
		{ asking, holds }: { readonly asking: Context.Key<never, Actor>; readonly holds: Holds },
		readings: ReadonlyMap<string, Reading>
	) =>
	(team: Read, change: TeamChange) =>
		Effect.gen(function* () {
			const person = yield* asking;
			const now = yield* Clock.currentTimeMillis;
			const viewer = { person, holds: holds(person as never), now };
			const open = yield* orLeftOut(Effect.sync(() => openList(readings, viewer, change.view)));
			if (!open?.mayShare) return yield* new PilasterMayNotShare();
			const { views } = team.state;
			const held = views.find(isAt(change.view));
			if (held && !seenIn(open.list, viewer, held).isWhole) return yield* new PilasterViewClosed();

			const written = (next: object) => [
				team.record(new PilasterTeamArranged({ id: PANEL, changes: [next as never] }))
			];
			const isReplaced = held?.version === (change.replaces ?? undefined);
			const changed = new PilasterViewChanged({
				view: held ? toldTo(open, viewer, held) : null
			});
			if (change._tag === 'DropView') {
				if (!held) return [];
				if (!isReplaced) return yield* changed;
				const { id, resource, lens } = held;
				return written({
					_tag: 'Dropped',
					view: { id, resource, ...(lens !== undefined && { lens }) }
				});
			}
			const { view } = change;
			const unseen = unseenIn(open.list, viewer, view);
			if (unseen !== undefined) return yield* new FieldUnseen({ field: unseen });
			if (held && Equal.equals(Struct.omit(held, ['by', 'version', 'at']), view)) return [];
			if (!isReplaced) return yield* changed;
			const isShared = (each: SavedView) => sharedList(readings, each) !== undefined;
			if (!held && views.filter(isShared).length >= MOST_VIEWS)
				return yield* new PilasterTeamFull({
					reason: `A panel holds at most ${MOST_VIEWS} shared views. Remove one first`
				});
			return written({ _tag: 'Kept', view, by: { id: person.id, name: person.name } });
		});
