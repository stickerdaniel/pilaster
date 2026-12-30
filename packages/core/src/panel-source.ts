import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { AnyAction } from './action.ts';
import type { Listing } from './address.ts';
import type { LinkPage } from './link-past.ts';
import type { PlaceValue } from './place.ts';
import type { AnyResource, Exports } from './resource.ts';
import type { Command } from './right.ts';
import { Waiting } from './waiting.ts';

export const RunEnd = Schema.Struct({
	how: Schema.Literals(['done', 'canceled', 'stopped', 'refused', 'failed']),
	reason: Schema.NullOr(
		Schema.Union([
			Schema.TaggedStruct('RightGone', {}),
			Schema.TaggedStruct('PersonGone', {}),
			Schema.TaggedStruct('ActionGone', {}),
			Schema.TaggedStruct('ListGone', {}),
			Schema.TaggedStruct('ListRefused', {}),
			Schema.TaggedStruct('TookTooLong', {}),
			Schema.TaggedStruct('Died', {}),
			Schema.TaggedStruct('StoodStill', {}),
			Schema.TaggedStruct('StorageRefused', { said: Schema.String }),
			Schema.TaggedStruct('FieldUnseen', { field: Schema.String }),
			Schema.TaggedStruct('FileMissing', { came: Schema.Int, of: Schema.Int })
		])
	)
});
export type RunEnd = typeof RunEnd.Type;

export const RunLeftOut = Schema.Struct({
	outcome: Schema.Literals(['refused', 'notNow', 'gone', 'failed', 'left']),
	text: Schema.NullOr(Schema.String),
	rejection: Schema.NullOr(Schema.Record(Schema.String, Schema.Json)),
	count: Schema.Int,
	records: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.NullOr(Schema.String) }))
});
export type RunLeftOut = typeof RunLeftOut.Type;

const RunStands = Schema.TaggedUnion({
	Waiting: { before: Schema.Int },
	Working: { done: Schema.Int, total: Schema.Int, beside: Schema.Int },
	Ended: RunEnd.fields
});

export const RunAnswer = Schema.Struct({
	resource: Schema.String,
	action: Schema.String,
	input: Schema.Json,
	stands: RunStands,
	done: Schema.Int,
	leftOut: Schema.Array(RunLeftOut),
	again: Schema.Array(Schema.String),
	made: Schema.optionalKey(Schema.Int)
});
export type RunAnswer = typeof RunAnswer.Type;

export const RunResult = Schema.TaggedUnion({
	Text: { text: Schema.String },
	File: {
		name: Schema.String,
		type: Schema.String,
		size: Schema.Int,
		address: Schema.String
	},
	Erased: {}
});
export type RunResult = typeof RunResult.Type;

export const SavedView = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	resource: Schema.String,
	lens: Schema.optionalKey(Schema.String),
	search: Schema.String,
	filters: Schema.Record(Schema.String, Schema.Array(Schema.Json)),
	sort: Schema.NullOr(Schema.Struct({ by: Schema.String, descending: Schema.Boolean })),
	columns: Schema.optionalKey(Schema.Array(Schema.String))
});
export type SavedView = typeof SavedView.Type;

export const LONGEST_NAME = 200;
export const LONGEST_VIEW = 10_000;

export const TeamView = Schema.Struct({
	...SavedView.fields,
	version: Schema.Int,
	savedBy: Schema.NullOr(Schema.String),
	savedAt: Schema.Number,
	closedFilters: Schema.Array(Schema.String),
	hasGoneParts: Schema.Boolean,
	mayChange: Schema.Boolean
});
export type TeamView = typeof TeamView.Type;

export type ViewPlace = Pick<SavedView, 'id' | 'resource' | 'lens'>;
export type TeamChange =
	| { readonly _tag: 'KeepView'; readonly view: SavedView; readonly replaces: number | null }
	| { readonly _tag: 'DropView'; readonly view: ViewPlace; readonly replaces: number };

export type DeskChange =
	| { readonly _tag: 'StartPins'; readonly pins: readonly string[] }
	| { readonly _tag: 'Pin'; readonly entry: string; readonly before: string | null }
	| { readonly _tag: 'Unpin'; readonly entry: string }
	| { readonly _tag: 'KeepView'; readonly view: SavedView }
	| { readonly _tag: 'DropView'; readonly id: string };

export const Desk = Schema.Struct({
	pins: Schema.NullOr(Schema.Array(Schema.String)),
	views: Schema.Array(SavedView)
});
export type Desk = typeof Desk.Type;

export const GivenResult = Schema.TaggedUnion({
	Text: {},
	File: { name: Schema.String, size: Schema.Int },
	Erased: {},
	Closed: {}
});
export type GivenResult = typeof GivenResult.Type;

export const OwnRun = Schema.Struct({
	id: Schema.String,
	resource: Schema.String,
	action: Schema.String,
	began: Schema.Number,
	count: Schema.NullOr(Schema.Int),
	done: Schema.Int,
	left: Schema.Int,
	leftOut: Schema.optionalKey(Schema.Int),
	stands: RunStands,
	result: Schema.optionalKey(GivenResult)
});
export type OwnRun = typeof OwnRun.Type;

export const SHOWN_FOR = 75;

export type HereWord =
	| { readonly _tag: 'Reads'; readonly resource: string; readonly id: string }
	| {
			readonly _tag: 'Edits';
			readonly tab: string;
			readonly resource: string;
			readonly id: string;
			readonly hidden: boolean;
	  }
	| {
			readonly _tag: 'Left';
			readonly tab: string;
			readonly resource: string;
			readonly id: string;
	  };

export const WhoIsHere = Schema.Struct({
	others: Schema.Array(Schema.String),
	count: Schema.Int,
	editsElsewhere: Schema.Boolean
});
export type WhoIsHere = typeof WhoIsHere.Type;

export const NOBODY: WhoIsHere = { others: [], count: 0, editsElsewhere: false };

export const NoticeOpens = Schema.Union([
	Schema.Struct({ resourceName: Schema.String, id: Schema.String }),
	Schema.Struct({ resourceName: Schema.String, lens: Schema.String }),
	Schema.Struct({ page: Schema.String }),
	Schema.Struct({ run: Schema.String })
]);
export type NoticeOpens = typeof NoticeOpens.Type;

export const Notices = Schema.Struct({
	unread: Schema.Int,
	list: Schema.optionalKey(
		Schema.Array(
			Schema.Struct({
				key: Schema.String,
				at: Schema.Number,
				text: Schema.String,
				opens: Schema.optionalKey(NoticeOpens),
				isUnread: Schema.Boolean
			})
		)
	)
});
export type Notices = typeof Notices.Type;

export const Pulse = Schema.Struct({
	runs: Schema.Array(OwnRun),
	desk: Schema.NullOr(Schema.Struct({ revision: Schema.String, ...Desk.fields })),
	team: Schema.optionalKey(
		Schema.NullOr(Schema.Struct({ revision: Schema.String, views: Schema.Array(TeamView) }))
	),
	here: Schema.optionalKey(WhoIsHere),
	notices: Schema.optionalKey(Notices),
	waiting: Schema.optionalKey(Schema.Array(Waiting))
});
export type Pulse = typeof Pulse.Type;

export const SearchAnswer = Schema.Struct({
	groups: Schema.Array(
		Schema.Struct({
			resource: Schema.String,
			count: Schema.Int,
			hits: Schema.Array(
				Schema.Struct({
					id: Schema.String,
					title: Schema.NullOr(Schema.String),
					record: Schema.Record(Schema.String, Schema.Json),
					labels: Schema.Record(Schema.String, Schema.String)
				})
			)
		})
	),
	unanswered: Schema.Array(Schema.String)
});
export type SearchAnswer = typeof SearchAnswer.Type;

export const Chosen = Schema.Union([
	Schema.Struct({ ids: Schema.Array(Schema.String) }),
	Schema.Struct({
		search: Schema.String,
		filters: Schema.Record(Schema.String, Schema.UndefinedOr(Schema.Array(Schema.Unknown))),
		lens: Schema.optionalKey(Schema.String),
		except: Schema.optionalKey(Schema.Array(Schema.String))
	}),
	Schema.Struct({ run: Schema.String })
]);
export type Chosen = typeof Chosen.Type;

export const IMPORT = 'Import';
export const REASON_TITLE = 'Why this row stayed out';

const Cells = Schema.Record(Schema.String, Schema.Json);

export const ImportAsked = Schema.Struct({
	line: Schema.Int,
	id: Schema.NullOr(Schema.String),
	own: Schema.String,
	values: Cells,
	names: Schema.Record(Schema.String, Schema.String),
	unread: Schema.Array(Schema.String)
});
export type ImportAsked = typeof ImportAsked.Type;

export const ImportChecked = Schema.Struct({
	line: Schema.Int,
	id: Schema.String,
	revision: Schema.NullOr(Schema.Int),
	met: Schema.Array(Schema.String),
	how: Schema.NullOr(Schema.Literals(['id', 'key', 'file', 'values'])),
	values: Cells,
	record: Schema.NullOr(Cells),
	labels: Schema.Record(Schema.String, Schema.String),
	archived: Schema.Boolean,
	refusals: Schema.Array(
		Schema.Struct({ fields: Schema.Array(Schema.String), text: Schema.String })
	),
	reason: Schema.NullOr(Schema.String)
});
export type ImportChecked = typeof ImportChecked.Type;

export interface ImportRow extends Pick<ImportChecked, 'line' | 'id' | 'revision' | 'met'> {
	readonly values: ImportChecked['values'];
	readonly cells: readonly string[];
	readonly reason: string | null;
}

export const ImportLeft = Schema.Struct({
	columns: Schema.Array(Schema.String),
	rows: Schema.Array(
		Schema.Struct({
			line: Schema.Int,
			cells: Schema.Array(Schema.String),
			reason: Schema.String
		})
	),
	next: Schema.NullOr(Schema.Int)
});
export type ImportLeft = typeof ImportLeft.Type;

export interface ImportStart {
	readonly id: string;
	readonly file: string;
	readonly columns: readonly string[];
	readonly rows: number;
	readonly parts: number;
	readonly existing: 'leaveOut' | 'change';
}

type Failure = { readonly _tag: string };

export interface RunSource {
	readonly start: (
		action: AnyAction,
		run: { readonly id: string; readonly chosen: Chosen; readonly input: object }
	) => Effect.Effect<void, Failure>;
	readonly answer: (id: string) => Effect.Effect<RunAnswer, Failure>;
	readonly cancel: (id: string) => Effect.Effect<void, Failure>;
	readonly result: (id: string) => Effect.Effect<RunResult | null, Failure>;
}

export interface ImportSource {
	readonly check: (
		resource: string,
		rows: readonly ImportAsked[]
	) => Effect.Effect<readonly ImportChecked[], Failure>;
	readonly start: (command: Command, start: ImportStart) => Effect.Effect<void, Failure>;
	readonly give: (
		id: string,
		part: number,
		rows: readonly ImportRow[]
	) => Effect.Effect<void, Failure>;
	readonly left: (id: string, after: number | null) => Effect.Effect<ImportLeft, Failure>;
}

export interface ExportAsked extends Omit<Listing<AnyResource>, 'take'> {
	readonly fields: readonly string[];
	readonly after: string | null;
}

export interface ExportRow {
	readonly record: { readonly [field in string]?: unknown };
	readonly labels: { readonly [field in string]?: string };
	readonly place: PlaceValue;
}

export interface ExportPage {
	readonly rows: readonly ExportRow[];
	readonly next: string | null;
}

interface SearchSource {
	readonly resources: readonly string[];
	readonly find: (asked: {
		readonly term: string;
		readonly only: string | null;
	}) => Effect.Effect<SearchAnswer, Failure>;
}

export interface PanelSources {
	readonly runs?: RunSource;
	readonly imports?: ImportSource;
	readonly search?: SearchSource;
	readonly exported?: (exports: Exports, asked: ExportAsked) => Effect.Effect<ExportPage, Failure>;
	readonly arrange?: (
		person: string,
		changes: readonly DeskChange[],
		commandId: string
	) => Effect.Effect<void, Failure>;
	readonly share?: (change: TeamChange, commandId: string) => Effect.Effect<void, Failure>;
	readonly linkPast?: (asked: {
		readonly resource: string;
		readonly id: string;
		readonly after: string | null;
	}) => Effect.Effect<LinkPage, Failure>;
	readonly mark?: (
		person: string,
		as: 'read' | 'removed',
		keys: readonly string[],
		commandId: string
	) => Effect.Effect<void, Failure>;
	readonly pulse?: (held: {
		readonly desk: string | null;
		readonly team?: string | null;
		readonly here?: HereWord;
		readonly notices?: true;
		readonly waiting?: true;
	}) => Effect.Effect<Pulse, Failure>;
	readonly counted?: readonly string[];
}

export class PanelSource extends Context.Service<PanelSource, PanelSources>()('Panel/Source') {}
