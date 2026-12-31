import * as Domain from '@alchemy.run/domain';
import type { DecisionClass } from '@alchemy.run/domain/Decision';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { SavedView, TeamView, type Right, type ViewPlace } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { eventsOf, KeptView, Name, storeOf } from './desk.ts';
import { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import type { Reading } from './here-live.ts';
import { late } from './late.ts';
import { FieldUnseen } from './refusals.ts';
import { onlyThese, StrictCommand } from './strict.ts';

export const PANEL = 'panel';

const SharedView = Schema.Struct({
	...SavedView.fields,
	by: Schema.NullOr(Actor),
	version: Schema.Int,
	at: Schema.Number
});
export type SharedView = typeof SharedView.Type;

const Team = Schema.Struct({ views: Schema.Array(SharedView) });
export type Team = typeof Team.Type;

const Place = Schema.Struct({
	id: Schema.String,
	resource: Schema.String,
	lens: Schema.optionalKey(Schema.String)
});
const Written = Schema.TaggedUnion({
	Kept: { view: SavedView, by: Actor },
	Dropped: { view: Place },
	Forgotten: { person: Schema.String }
});
type Written = typeof Written.Type;

export const isAt =
	(place: ViewPlace) =>
	({ id, resource, lens }: ViewPlace) =>
		id === place.id && resource === place.resource && lens === place.lens;

const applied = (
	{ views }: Team,
	change: Written,
	{ seq, at }: Domain.Aggregate.Envelope
): Team => {
	switch (change._tag) {
		case 'Kept': {
			const { view, by } = change;
			const next = { ...view, by, version: seq, at: at.epochMilliseconds };
			const place = views.findIndex(isAt(view));
			return { views: place < 0 ? [...views, next] : views.with(place, next) };
		}
		case 'Dropped': {
			const isDropped = isAt(change.view);
			return { views: views.filter((view) => !isDropped(view)) };
		}
		case 'Forgotten':
			return {
				views: views.map((view) => (view.by?.id === change.person ? { ...view, by: null } : view))
			};
	}
};

const folds = { state: Team, changes: Schema.Array(Written) };
const events = eventsOf('Team', folds);
export const PilasterTeamArranged = events.Arranged;
const store = storeOf('Team', events, { state: Team, initial: { views: [] }, applied });
export const { Store: PilasterTeam, Keep: PilasterKeepTeam, Tidy: PilasterTidyTeam } = store;

export class PilasterMayNotShare extends Domain.Rejection('PilasterMayNotShare') {}
export class PilasterViewClosed extends Domain.Rejection('PilasterViewClosed') {}
export class PilasterViewChanged extends Domain.Rejection('PilasterViewChanged', {
	view: Schema.NullOr(TeamView)
}) {}
export class PilasterTeamFull extends Domain.Rejection('PilasterTeamFull', {
	reason: Schema.String
}) {}

const Change = Schema.Union([
	onlyThese({
		_tag: Schema.tag('KeepView'),
		view: KeptView,
		replaces: Schema.NullOr(Schema.Int)
	}),
	onlyThese({
		_tag: Schema.tag('DropView'),
		view: onlyThese({ id: Name, resource: Name, lens: Schema.optionalKey(Name) }),
		replaces: Schema.Int
	})
]);

const deciding = late(
	() => import('./team-deciding.ts'),
	({ sharingWith }) => sharingWith
);

export const sharingOf = <Session extends Right, Person extends Actor>({
	session,
	person: asker,
	holds
}: Setup<Session, Person>) => {
	const Share = Object.assign(
		StrictCommand(
			'PilasterShareViews',
			{
				middleware: [session] as readonly [Session],
				input: { change: Change },
				events: [PilasterTeamArranged],
				rejects: [
					PilasterMayNotShare,
					PilasterViewClosed,
					FieldUnseen,
					PilasterViewChanged,
					PilasterTeamFull
				]
			},
			{
				description: FOR_TOOLS
					? 'Share a view of a list with everybody who may open the list, change it, or remove it for everybody. Send as replaces the version that you read last, and null for a new view.'
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	return (readings: ReadonlyMap<string, Reading>) => {
		const share = Effect.map(deciding, (sharingWith) =>
			sharingWith({ asking: asker as Context.Key<never, Actor>, holds: holds as never }, readings)
		);
		return Domain.Decision(
			Share as unknown as Domain.Command.Any,
			{
				reads: { team: PilasterTeam },
				keyOf: () => ({ team: PANEL }),
				decide: ({ team }: { readonly team: never }, { change }: { readonly change: never }) =>
					Effect.flatMap(share, (decide) => decide(team, change))
			} as never
		) as unknown as DecisionClass<
			Extract<typeof Share, Domain.Command.Any>,
			{ readonly team: typeof PilasterTeam }
		>;
	};
};

type Sharing<Session extends Right> = ReturnType<ReturnType<typeof sharingOf<Session, Actor>>>;
export interface ShareViews<Session extends Right> extends Sharing<Session> {
	readonly decisionName: 'PilasterShareViews';
}

const changeTeam = Effect.fnUntraced(function* (changesOf: (team: Team) => readonly Written[]) {
	const teams = yield* PilasterTeam;
	const commandId = crypto.randomUUID();
	const changeAt = (expectedVersion: number): Effect.Effect<number> =>
		Effect.gen(function* () {
			const changes = changesOf(yield* teams.get(PANEL));
			if (changes.length === 0) return 0;
			const arranged = new PilasterTeamArranged({ id: PANEL, changes });
			yield* teams.import(PANEL, [arranged], { commandId, expectedVersion });
			return changes.length;
		}).pipe(
			Effect.catchTag('UnexpectedVersion', ({ version }) => changeAt(version)),
			Effect.orDie
		);
	const count = yield* changeAt(0);
	yield* Effect.orDie(teams.compact(PANEL, PilasterKeepTeam));
	return count;
});

export const forgetInTeam = (person: string) =>
	changeTeam(({ views }) =>
		views.some(({ by }) => by?.id === person) ? [{ _tag: 'Forgotten', person }] : []
	);

export interface ViewToForget extends Pick<
	SavedView,
	'id' | 'name' | 'resource' | 'lens' | 'search' | 'filters'
> {
	readonly savedBy: string | null;
}

export const forgetViews = (isForgotten: (view: ViewToForget) => boolean) =>
	changeTeam(({ views }) =>
		views
			.filter(({ by, id, name, resource, lens, search, filters }) =>
				isForgotten({
					id,
					name,
					resource,
					...(lens !== undefined && { lens }),
					search,
					filters,
					savedBy: by && by.name
				})
			)
			.map(({ id, resource, lens }) => ({
				_tag: 'Dropped',
				view: { id, resource, ...(lens !== undefined && { lens }) }
			}))
	);
