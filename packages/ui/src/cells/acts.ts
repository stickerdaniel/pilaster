import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Cell, CellSpot, To, type Place } from './cells.ts';
import type { Held } from './held-rows.ts';

export const Act = UiSchema.TaggedEnum({
	Reached: { spot: CellSpot },
	Opened: { spot: CellSpot, phone: Schema.Boolean },
	Started: { field: Schema.String },
	Loaded: { arrived: Schema.Boolean },
	Closed: { to: To },
	OpenedForm: {},
	Dropped: { turn: Schema.Int },
	Resent: { cell: Cell },
	SoughtNext: {},
	Found: { cell: Cell, phone: Schema.Boolean },
	Arrived: {},
	Updated: {}
});
export type Act = typeof Act.Type;

export interface Edits {
	readonly open: (CellSpot & { readonly phone: boolean; readonly leaves?: boolean }) | null;
	readonly at: CellSpot | null;
	readonly held: Held | null;
	readonly arriving: {
		readonly left: string;
		readonly field: string;
		readonly phone: boolean;
		readonly last: boolean;
		readonly from?: { readonly spot: CellSpot; readonly to: To };
	} | null;
	readonly ready: boolean;
	readonly lost: boolean;
}

export const NO_EDITS: Edits = {
	open: null,
	at: null,
	held: null,
	arriving: null,
	ready: false,
	lost: false
};

export type Listing = Pick<Place, 'route' | 'path' | 'at'>;
