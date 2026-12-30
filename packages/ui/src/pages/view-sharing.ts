import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, type Query, UiSchema } from 'effect/ui';
import { LONGEST_VIEW, SavedView, TeamView, type TeamChange } from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import { LateCalls, ReadPulse } from '../resource/panel-queries.ts';
import { arranging, keeping, Sent, TOO_LONG } from './view-sending.ts';
import { placeOf } from './view-store.ts';

const Stands = { team: Schema.Array(TeamView), at: Schema.Number };

export const Shared = UiSchema.TaggedEnum({
	Done: Stands,
	Changed: { ...Stands, view: Schema.NullOr(TeamView) },
	Refused: { reason: Schema.String },
	Unanswered: {}
});
export type Shared = typeof Shared.Type;

const WHY: Readonly<Record<string, string>> = {
	PilasterMayNotShare: 'You do not have the right to change the views of the team.',
	PilasterViewClosed: 'A part of it is closed to you.',
	FieldUnseen: 'A part of it is closed to you.'
};

const Refusal = Schema.Struct({
	rejection: Schema.Struct({
		_tag: Schema.String,
		reason: Schema.optional(Schema.String),
		view: Schema.optional(Schema.NullOr(TeamView))
	})
});
const refusalFrom = Schema.decodeUnknownOption(Schema.toType(Refusal));

const isSamePlace = (a: SavedView, b: SavedView) =>
	a.id === b.id && a.resource === b.resource && a.lens === b.lens;

const after = (team: readonly TeamView[], place: SavedView, view: TeamView | null) => {
	const at = team.findIndex((each) => isSamePlace(each, place));
	if (at < 0) return view ? [...team, view] : team;
	return view ? team.with(at, view) : team.toSpliced(at, 1);
};

const sharing = (
	team: readonly TeamView[],
	view: SavedView,
	change: TeamChange
): Effect.Effect<Shared, never, ReadPulse | LateCalls | Query.Cache> =>
	Effect.gen(function* () {
		const { share, whileSignedIn } = yield* LateCalls;
		if (!share) return Shared.Refused({ reason: 'This panel shares no views.' });
		if (JSON.stringify(view).length > LONGEST_VIEW) return Shared.Refused({ reason: TOO_LONG });
		yield* whileSignedIn(untilAnswered(share(change, SecureRandom.uuidV4Unsafe())));
		const at = yield* Clock.currentTimeMillis;
		yield* ReadPulse.invalidate();
		const read = yield* Effect.option(ReadPulse.get({ awaited: null, desk: true }));
		const pulse = Option.getOrUndefined(read);
		if (pulse?.team && pulse.asked >= at)
			return Shared.Done({ team: pulse.team.views, at: pulse.asked });
		const next: TeamView = {
			...view,
			version: change.replaces ?? 0,
			savedBy: null,
			savedAt: at,
			closedFilters: [],
			hasGoneParts: false,
			mayChange: true
		};
		return Shared.Done({ team: after(team, view, change._tag === 'KeepView' ? next : null), at });
	}).pipe(
		Effect.catch((failure) =>
			Effect.map(Clock.currentTimeMillis, (at) => {
				if (failure._tag !== 'Rejected') return Shared.Unanswered();
				const { rejection } = Option.getOrElse(refusalFrom(failure), () => ({
					rejection: { _tag: '', view: undefined, reason: undefined }
				}));
				if (rejection.view !== undefined)
					return Shared.Changed({
						team: after(team, view, rejection.view),
						at,
						view: rejection.view
					});
				const { _tag, reason } = rejection;
				return Shared.Refused({
					reason: WHY[_tag] ?? (reason ? `${reason}.` : 'The server refused it.')
				});
			})
		)
	);

const Args = { team: Schema.Array(TeamView), view: SavedView };

export class ShareView extends Command.Service<ShareView>()('ui/ShareView', {
	args: { ...Args, replaces: Schema.NullOr(Schema.Int) },
	success: Shared
}) {}

export class UnshareView extends Command.Service<UnshareView>()('ui/UnshareView', {
	args: { ...Args, replaces: Schema.Int },
	success: Shared
}) {}

export const Moved = Schema.Struct({ own: Schema.NullOr(Sent), all: Schema.NullOr(Shared) });
export type Moved = typeof Moved.Type;

export class MoveView extends Command.Service<MoveView>()('ui/MoveView', {
	args: { ...Args, person: Schema.String, replaces: Schema.NullOr(Schema.Int) },
	success: Moved
}) {}

interface Given<Replaces> {
	readonly team: readonly TeamView[];
	readonly view: SavedView;
	readonly replaces: Replaces;
}

const inPlace = Effect.context<LateCalls | ReadPulse | Query.Cache>();

const shareAs = ({ team, view, replaces }: Given<number | null>) =>
	sharing(team, view, { _tag: 'KeepView', view, replaces });
const unshare = ({ team, view, replaces }: Given<number>) =>
	sharing(team, view, { _tag: 'DropView', view: placeOf(view), replaces });

const moving = Effect.fnUntraced(function* ({
	person,
	team,
	view,
	replaces
}: Given<number | null> & { readonly person: string }) {
	if (replaces === null) {
		const all = yield* shareAs({ team, view, replaces });
		if (all._tag !== 'Done') return { own: null, all };
		const own = yield* arranging(person, (views) => ({
			change: { _tag: 'DropView', id: view.id },
			list: views.filter(({ id }) => id !== view.id)
		}));
		return { own, all };
	}
	const { id, resource, lens, name, ...content } = view;
	const own = yield* arranging(
		person,
		keeping({ person, id, resource, lens, name, content, isNew: true })
	);
	if (own._tag !== 'Done') return { own, all: null };
	return { own, all: yield* unshare({ team, view, replaces }) };
});

export const viewShares = Layer.mergeAll(
	ShareView.toLayer(
		Effect.map(inPlace, (context) => (given) => Effect.provideContext(shareAs(given), context))
	),
	UnshareView.toLayer(
		Effect.map(inPlace, (context) => (given) => Effect.provideContext(unshare(given), context))
	),
	MoveView.toLayer(
		Effect.map(inPlace, (context) => (given) => Effect.provideContext(moving(given), context))
	)
);
