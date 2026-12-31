import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Destination } from './anchor.ts';
import { ChevronsUpDownIcon, Icon } from './shadcn/icon.ts';
import { hasMenus, WholeAccountMenu } from './shadcn/late-menus.ts';
import { cn } from './shadcn/utils.ts';
import { Kept, UNTOUCHED, Waiting } from './shadcn/waiting.ts';

export const AccountEvents = UiSchema.TaggedEnum({ Left: {}, AskedForKeys: {} });

export const AccountProps = Schema.Struct({
	side: Schema.Literals(['right', 'top']),
	narrow: Schema.Boolean,
	links: Schema.Array(Schema.Struct({ title: Schema.String, ...Destination.fields })),
	signOut: Schema.String
});

export const accountTrigger = (narrow: boolean) =>
	cn(
		'flex h-12 w-full items-center gap-2 rounded-md text-left outline-hidden hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-expanded:bg-sidebar-accent',
		!narrow && 'p-2'
	);

export const accountMark = <Msg>(h: Html.H<Msg>, narrow: boolean) =>
	!narrow && Icon(h, ChevronsUpDownIcon, 'size-4 shrink-0 text-muted-foreground');

const AccountMessage = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Left: {},
	AskedForKeys: {}
});

export const AccountMenu = Html.component({
	name: 'AccountMenu',
	props: AccountProps,
	model: Schema.Struct({ kept: Schema.NullOr(Kept) }),
	message: AccountMessage,
	events: AccountEvents,
	slots: ['person'],
	restore: false
}).make({
	init: () => ({ kept: hasMenus() ? UNTOUCHED : null }),
	update: {
		Took: ($, { kept }) => $.set({ kept }),
		Left: ($, left) => $.emit(left),
		AskedForKeys: ($, asked) => $.emit(asked)
	},
	view: (h, { kept }) => {
		const { narrow } = h.props;
		const id = h.id('trigger');
		if (kept)
			return WholeAccountMenu(h, {
				key: 'whole',
				props: { ...h.props, id, kept },
				slots: { person: h.slots.person },
				onEmit: {
					Left: () => AccountMessage.Left(),
					AskedForKeys: () => AccountMessage.AskedForKeys()
				},
				fallback: () => h.el('template')
			});
		return Waiting(h, {
			key: 'waiting',
			props: {
				id,
				look: 'menu',
				class: accountTrigger(narrow),
				loads: false,
				opens: false,
				disabled: false,
				readonly: false,
				invalid: false,
				describedBy: undefined
			},
			slots: { face: [h.slots.person, accountMark(h, narrow)] },
			onEmit: {
				Took: ({ kept }) => AccountMessage.Took({ kept }),
				Typed: () => undefined,
				Left: () => undefined
			}
		});
	}
});
