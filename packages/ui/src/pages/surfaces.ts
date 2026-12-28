import type { Html } from 'effect/ui/html';
import type { AnyResource, Found } from '#repo/core/internal';
import type { Pages } from './desk.ts';
import type { AnyRow } from './kit.ts';
import type { SavedChange } from './saved.ts';
import type { Many } from './selection.ts';

interface Saved {
	readonly change: typeof SavedChange.Type | null;
	readonly stays: boolean;
}

interface Shown<Msg> {
	readonly person: string;
	readonly docks: boolean;
	readonly found: Found<AnyResource> | null;
	readonly asked: {
		readonly open: boolean;
		readonly turn: number;
		readonly action: string;
		readonly row: typeof AnyRow.Type | null;
		readonly many: Many | null;
	} | null;
	readonly form: {
		readonly open: boolean;
		readonly turn: number;
		readonly jumps: number;
		readonly action: string | null;
		readonly given: Readonly<Record<string, { readonly id: string; readonly label: string }>>;
	};
	readonly on: {
		readonly SavedAction: (saved: Saved) => Msg;
		readonly StartedRun: (started: { readonly id: string }) => Msg;
		readonly ClosedAction: () => Msg;
		readonly SavedForm: (saved: Saved) => Msg;
		readonly ClosedForm: () => Msg;
		readonly ReleasedForm: () => Msg;
		readonly Settled: () => Msg;
	};
}

const NOTHING_ASKED = { open: false, turn: 0, action: null, row: null, many: null };

export const surfaces = <Msg>(
	h: Html.H<Msg>,
	{ kit, Form }: Pages,
	{ person, docks, found, asked, form, on }: Shown<Msg>
) => {
	const { resourceName } = kit.resource;
	const live = found && {
		record: found.record,
		withheld: found.withheld,
		locked: found.locked,
		labels: found.labels,
		available: found.available
	};
	const { open, turn, action, row, many } = asked ?? NOTHING_ASKED;
	const isLive = live !== null && live.record.id === row?.record.id;
	const shared = { docks, person };
	return [
		Form(h, {
			key: `action ${resourceName}`,
			props: { open, turn, action, row: isLive ? live : row, many, given: {}, ...shared },
			onEmit: {
				Saved: ({ change, stays }) => on.SavedAction({ change, stays }),
				Started: ({ id }) => on.StartedRun({ id }),
				Closed: () => on.ClosedAction(),
				Released: () => undefined,
				Settled: () => on.Settled()
			}
		}),
		Form(h, {
			key: `form ${resourceName} ${form.jumps}`,
			props: {
				open: form.open,
				turn: form.turn,
				action: form.action,
				row: live,
				many: null,
				given: form.given,
				...shared
			},
			onEmit: {
				Saved: ({ change, stays }) => on.SavedForm({ change, stays }),
				Started: () => undefined,
				Closed: () => on.ClosedForm(),
				Released: () => on.ReleasedForm(),
				Settled: () => on.Settled()
			}
		})
	];
};
